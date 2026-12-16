import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

import { ProviderPermanentError } from '../../../providerFailure.ts';
import {
  PETLIBRO_APP_SN,
  PETLIBRO_WORK_RECORD_PAGE_SIZE,
  PetLibroCode,
} from '../constants.ts';
import { PetLibroClient, PetLibroClientError } from '../PetLibroClient.ts';
import {
  DEVICE_LIST,
  FEEDER_SN,
  envelope,
  petLibroCloud,
  workRecordDay,
  type PetLibroHandler,
} from './petLibroFixtures.ts';

function client(
  options: { token?: string; onToken?: (t: string) => void } = {},
) {
  return new PetLibroClient({
    email: 'cat@example.com',
    password: 'secret',
    region: 'US',
    timeZone: 'Europe/Bucharest',
    retryBaseDelayMs: 0,
    ...options,
  });
}

function install(handlers: Parameters<typeof petLibroCloud>[0]) {
  const cloud = petLibroCloud(handlers);
  mock.method(globalThis, 'fetch', cloud.fetchImpl);
  return cloud.seen;
}

describe('PetLibroClient login', () => {
  afterEach(() => mock.restoreAll());

  const minting = () =>
    install({
      '/member/auth/login': () => envelope({ token: 'tok-1' }),
    });

  it('answers the token the cloud mints', async () => {
    minting();

    assert.equal(await client().login(), 'tok-1');
  });

  it('hands each minted token over to be stored', async () => {
    const minted: string[] = [];
    minting();

    await client({ onToken: (t) => minted.push(t) }).login();

    assert.deepEqual(minted, ['tok-1']);
  });

  it('logs in with an MD5 of the password', async () => {
    const seen = minting();

    await client().login();

    assert.equal(seen[0].body.password, '5ebe2294ecd0e0f08eab7690d2a6ee69');
  });

  it('logs in as the Android app', async () => {
    const seen = minting();

    await client().login();

    assert.equal(seen[0].body.appSn, PETLIBRO_APP_SN);
  });

  it("logs in to the account's region", async () => {
    const seen = minting();

    await client().login();

    assert.equal(seen[0].body.country, 'US');
  });

  it("sends the account's time zone", async () => {
    const seen = minting();

    await client().login();

    assert.equal(seen[0].headers.get('timezone'), 'Europe/Bucharest');
  });

  it('treats a rejected password as permanent', async () => {
    install({
      '/member/auth/login': () => envelope(null, PetLibroCode.ILLEGAL_PASSWORD),
    });

    await assert.rejects(client().login(), ProviderPermanentError);
  });
});

/** A device list that answers only a request carrying `token`. */
function listFor(token: string): PetLibroHandler {
  return (_body, headers) =>
    headers.get('token') === token
      ? envelope(DEVICE_LIST)
      : envelope(null, PetLibroCode.NOT_YET_LOGIN);
}

describe('PetLibroClient session', () => {
  afterEach(() => mock.restoreAll());

  it('reuses a stored token without logging in', async () => {
    const minted: string[] = [];
    install({ '/device/device/list': listFor('stored') });

    const devices = await client({
      token: 'stored',
      onToken: (t) => minted.push(t),
    }).listDevices();

    assert.equal(devices.length, DEVICE_LIST.length);
    assert.deepEqual(minted, []);
  });

  it('logs in again once when the cloud no longer accepts the token', async () => {
    const minted: string[] = [];
    install({
      '/member/auth/login': () => envelope({ token: 'fresh' }),
      '/device/device/list': listFor('fresh'),
    });

    const devices = await client({
      token: 'displaced',
      onToken: (t) => minted.push(t),
    }).listDevices();

    assert.equal(devices.length, DEVICE_LIST.length);
    assert.deepEqual(minted, ['fresh']);
  });

  it('gives up instead of logging in again when the fresh token is refused too', async () => {
    const minted: string[] = [];
    install({
      '/member/auth/login': () => envelope({ token: 'fresh' }),
      '/device/device/list': () => envelope(null, PetLibroCode.NOT_YET_LOGIN),
    });

    const error = await client({
      token: 'displaced',
      onToken: (t) => minted.push(t),
    })
      .listDevices()
      .catch((e: unknown) => e);

    assert.ok(error instanceof PetLibroClientError);
    assert.equal(error.code, PetLibroCode.NOT_YET_LOGIN);
    assert.deepEqual(minted, ['fresh']);
  });

  it('answers the devices after a transient server error', async () => {
    let failed = false;
    install({
      '/device/device/list': () => {
        if (failed) return envelope(DEVICE_LIST);
        failed = true;
        return new Response('busy', { status: 503 });
      },
    });

    const devices = await client({ token: 'stored' }).listDevices();

    assert.equal(devices.length, DEVICE_LIST.length);
  });

  it('fails with the server status when the server keeps failing', async () => {
    install({
      '/device/device/list': () => new Response('busy', { status: 503 }),
    });

    const error = await client({ token: 'stored' })
      .listDevices()
      .catch((e: unknown) => e);

    assert.ok(error instanceof PetLibroClientError);
    assert.equal(error.status, 503);
  });
});

/**
 * Work records as the cloud files them: a request gets those of the types and
 * window it names, newest first, at most `size` of them.
 */
function workRecordList(
  filed: Array<{ recordTime: number; type: string }>,
): PetLibroHandler {
  return (body) => {
    const { startTime, endTime, size } = body;
    if (
      typeof startTime !== 'number' ||
      typeof endTime !== 'number' ||
      typeof size !== 'number'
    ) {
      return envelope(null, 1002);
    }
    const types = Array.isArray(body.type) ? body.type : [];
    const page = filed
      .filter(
        ({ recordTime, type }) =>
          recordTime >= startTime &&
          recordTime <= endTime &&
          (types.length === 0 || types.includes(type)),
      )
      .toSorted((a, b) => b.recordTime - a.recordTime)
      .slice(0, size);
    return envelope([workRecordDay(page)]);
  };
}

describe('PetLibroClient work records', () => {
  afterEach(() => mock.restoreAll());

  const HOUR = 3_600_000;
  const END = Date.UTC(2026, 11, 10, 12);
  const DISPENSE = 'GRAIN_OUTPUT_SUCCESS';

  it('returns every dispense of a window holding more than a page of them', async () => {
    const times = Array.from(
      { length: PETLIBRO_WORK_RECORD_PAGE_SIZE + 1 },
      (_, i) => END - i * HOUR,
    );
    install({
      '/device/workRecord/list': workRecordList(
        times.map((recordTime) => ({ recordTime, type: DISPENSE })),
      ),
    });

    const records = await client({ token: 'stored' }).dispensesBetween(
      FEEDER_SN,
      END - 30 * 24 * HOUR,
      END,
    );

    assert.deepEqual(
      records.map((record) => record.recordTime),
      times,
    );
  });

  it('returns only dispenses', async () => {
    install({
      '/device/workRecord/list': workRecordList([
        { recordTime: END - HOUR, type: DISPENSE },
        { recordTime: END - 2 * HOUR, type: 'DETECTION_EVENT' },
      ]),
    });

    const records = await client({ token: 'stored' }).dispensesBetween(
      FEEDER_SN,
      0,
      END,
    );

    assert.deepEqual(
      records.map((record) => record.recordTime),
      [END - HOUR],
    );
  });

  it('throws when a full page does not move the window back', async () => {
    // Every record sits after the window's end, so narrowing to the oldest
    // one would ask for the same page again.
    const stuck = Array.from(
      { length: PETLIBRO_WORK_RECORD_PAGE_SIZE },
      () => ({ recordTime: END + HOUR, actualGrainNum: 1 }),
    );
    install({
      '/device/workRecord/list': () => envelope([workRecordDay(stuck)]),
    });

    await assert.rejects(
      client({ token: 'stored' }).dispensesBetween(FEEDER_SN, 0, END),
      /did not page/,
    );
  });
});
