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

  it('sends the app identity and an MD5 of the password, and keeps the token', async () => {
    const minted: string[] = [];
    const seen = install({
      '/member/auth/login': () => envelope({ token: 'tok-1' }),
    });

    const token = await client({ onToken: (t) => minted.push(t) }).login();

    assert.equal(token, 'tok-1');
    assert.deepEqual(minted, ['tok-1']);
    assert.equal(seen[0].body.appSn, PETLIBRO_APP_SN);
    assert.equal(seen[0].body.country, 'US');
    assert.equal(seen[0].body.password, '5ebe2294ecd0e0f08eab7690d2a6ee69');
    assert.equal(seen[0].headers.get('timezone'), 'Europe/Bucharest');
  });

  it('treats a rejected password as permanent', async () => {
    install({
      '/member/auth/login': () => envelope(null, PetLibroCode.ILLEGAL_PASSWORD),
    });

    await assert.rejects(client().login(), ProviderPermanentError);
  });
});

describe('PetLibroClient session', () => {
  afterEach(() => mock.restoreAll());

  it('reuses a stored token without logging in', async () => {
    const seen = install({
      '/device/device/list': () => envelope(DEVICE_LIST),
    });

    const devices = await client({ token: 'stored' }).listDevices();

    assert.equal(devices.length, DEVICE_LIST.length);
    assert.deepEqual(
      seen.map((r) => r.path),
      ['/device/device/list'],
    );
    assert.equal(seen[0].headers.get('token'), 'stored');
  });

  it('logs in again once when the cloud no longer accepts the token', async () => {
    const minted: string[] = [];
    let listCalls = 0;
    const seen = install({
      '/member/auth/login': () => envelope({ token: 'fresh' }),
      '/device/device/list': () =>
        ++listCalls === 1
          ? envelope(null, PetLibroCode.NOT_YET_LOGIN)
          : envelope(DEVICE_LIST),
    });

    const devices = await client({
      token: 'displaced',
      onToken: (t) => minted.push(t),
    }).listDevices();

    assert.equal(devices.length, DEVICE_LIST.length);
    assert.deepEqual(minted, ['fresh']);
    assert.equal(seen[2].headers.get('token'), 'fresh');
  });

  it('gives up instead of logging in again when the fresh token is refused too', async () => {
    const seen = install({
      '/member/auth/login': () => envelope({ token: 'fresh' }),
      '/device/device/list': () => envelope(null, PetLibroCode.NOT_YET_LOGIN),
    });

    const error = await client({ token: 'displaced' })
      .listDevices()
      .catch((e: unknown) => e);

    assert.ok(error instanceof PetLibroClientError);
    assert.equal(error.code, PetLibroCode.NOT_YET_LOGIN);
    assert.equal(seen.length, 3);
  });

  it('retries a server error before giving the answer', async () => {
    let calls = 0;
    install({
      '/device/device/list': () =>
        ++calls === 1
          ? new Response('busy', { status: 503 })
          : envelope(DEVICE_LIST),
    });

    const devices = await client({ token: 'stored' }).listDevices();

    assert.equal(calls, 2);
    assert.equal(devices.length, DEVICE_LIST.length);
  });
});

describe('PetLibroClient work records', () => {
  afterEach(() => mock.restoreAll());

  const HOUR = 3_600_000;
  const END = Date.UTC(2026, 11, 10, 12);

  it('follows a full page with the window ending before its oldest record', async () => {
    const fullPage = Array.from(
      { length: PETLIBRO_WORK_RECORD_PAGE_SIZE },
      (_, i) => ({ recordTime: END - i * HOUR, actualGrainNum: 1 }),
    );
    const oldest = END - (PETLIBRO_WORK_RECORD_PAGE_SIZE - 1) * HOUR;
    const pages = [
      [workRecordDay(fullPage)],
      [workRecordDay([{ recordTime: oldest - HOUR, actualGrainNum: 2 }])],
    ];
    const seen = install({
      '/device/workRecord/list': () => envelope(pages.shift() ?? []),
    });

    const records = await client({ token: 'stored' }).dispensesBetween(
      FEEDER_SN,
      END - 30 * 24 * HOUR,
      END,
    );

    assert.equal(records.length, PETLIBRO_WORK_RECORD_PAGE_SIZE + 1);
    assert.equal(seen.length, 2);
    assert.equal(seen[0].body.endTime, END);
    assert.equal(seen[1].body.endTime, oldest - 1);
    assert.deepEqual(seen[0].body.type, ['GRAIN_OUTPUT_SUCCESS']);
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
