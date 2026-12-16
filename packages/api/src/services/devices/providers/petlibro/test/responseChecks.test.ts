import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

import { PETLIBRO_WORK_RECORD_PAGE_SIZE } from '../constants.ts';
import { PetLibroClient } from '../PetLibroClient.ts';
import {
  ResponseShapeError,
  type SkippedItem,
} from '../../../../../lib/responseShape.ts';
import {
  DEVICE_LIST,
  FEEDER_SN,
  PET_LIST,
  envelope,
  petLibroCloud,
  workRecordDay,
} from './petLibroFixtures.ts';

const END = Date.UTC(2026, 11, 10, 12);
const HOUR = 3_600_000;

function client(skipped: SkippedItem[] = []) {
  return new PetLibroClient({
    email: 'cat@example.com',
    password: 'secret',
    region: 'US',
    timeZone: 'Europe/Bucharest',
    token: 'stored',
    retryBaseDelayMs: 0,
    onItemSkipped: (item) => skipped.push(item),
  });
}

function answer(path: string, response: () => Response) {
  mock.method(
    globalThis,
    'fetch',
    petLibroCloud({ [path]: response }).fetchImpl,
  );
}

/** `value` without `key`, as a vendor drop arrives. */
function without(value: Record<string, unknown>, key: string) {
  const rest = { ...value };
  delete rest[key];
  return rest;
}

async function shapeError(promise: Promise<unknown>) {
  const error = await promise.catch((e: unknown) => e);
  assert.ok(error instanceof ResponseShapeError);
  return error;
}

describe('PetLibro envelope', () => {
  afterEach(() => mock.restoreAll());

  it('fails the request when the envelope has no code', async () => {
    answer(
      '/device/device/list',
      () => new Response(JSON.stringify({ msg: 'success', data: [] })),
    );

    const error = await shapeError(client().listDevices());

    assert.equal(error.path, '');
    assert.match(error.message, /required properties code/);
  });

  it('fails a login whose payload has no token', async () => {
    answer('/member/auth/login', () => envelope({ session: 'tok-1' }));

    const error = await shapeError(client().login());

    assert.equal(error.path, '/data');
    assert.match(error.message, /required properties token/);
  });
});

describe('PetLibro device list', () => {
  afterEach(() => mock.restoreAll());

  it('keeps every device of a valid list', async () => {
    const skipped: SkippedItem[] = [];
    answer('/device/device/list', () => envelope(DEVICE_LIST));

    const devices = await client(skipped).listDevices();

    assert.deepEqual(
      devices.map((device) => device.deviceSn),
      DEVICE_LIST.map((device) => device.deviceSn),
    );
    assert.deepEqual(skipped, []);
  });

  it('keeps a device carrying a field nothing reads', async () => {
    const skipped: SkippedItem[] = [];
    answer('/device/device/list', () =>
      envelope([{ ...DEVICE_LIST[0], firmwareChannel: { beta: true } }]),
    );

    const devices = await client(skipped).listDevices();

    assert.equal(devices.length, 1);
    assert.deepEqual(skipped, []);
  });

  it('skips a device without a serial and keeps the rest', async () => {
    const skipped: SkippedItem[] = [];
    answer('/device/device/list', () =>
      envelope([DEVICE_LIST[0], without(DEVICE_LIST[1], 'deviceSn')]),
    );

    const devices = await client(skipped).listDevices();

    assert.deepEqual(
      devices.map((device) => device.deviceSn),
      [FEEDER_SN],
    );
    assert.deepEqual(skipped, [
      {
        request: 'PetLibro POST /device/device/list',
        path: '/data/1',
        detail: 'must have required properties deviceSn',
      },
    ]);
  });

  it('reads an empty payload as no devices', async () => {
    answer('/device/device/list', () => envelope(null));

    assert.deepEqual(await client().listDevices(), []);
  });

  it('fails the request when the payload is not a list', async () => {
    answer('/device/device/list', () => envelope({ devices: DEVICE_LIST }));

    const error = await shapeError(client().listDevices());

    assert.equal(error.path, '/data');
  });
});

describe('PetLibro pet list', () => {
  afterEach(() => mock.restoreAll());

  it('skips a pet without an id and keeps the rest', async () => {
    const skipped: SkippedItem[] = [];
    answer('/member/pet/list', () =>
      envelope({
        petLimit: 11,
        petList: [without(PET_LIST[0], 'id'), PET_LIST[1]],
      }),
    );

    const pets = await client(skipped).listPets();

    assert.deepEqual(
      pets.map((pet) => pet.id),
      [PET_LIST[1].id],
    );
    assert.deepEqual(
      skipped.map((item) => item.path),
      ['/data/petList/0'],
    );
  });
});

describe('PetLibro live state', () => {
  afterEach(() => mock.restoreAll());

  it('reads an empty payload as nothing known', async () => {
    answer('/device/device/realInfo', () => envelope(null));

    assert.deepEqual(await client().realInfo(FEEDER_SN), {});
  });

  it('fails the request when online is not a boolean', async () => {
    answer('/device/device/realInfo', () => envelope({ online: 'yes' }));

    const error = await shapeError(client().realInfo(FEEDER_SN));

    assert.equal(error.path, '/data/online');
  });
});

describe('PetLibro work records', () => {
  afterEach(() => mock.restoreAll());

  it('keeps a record carrying a field nothing reads', async () => {
    const skipped: SkippedItem[] = [];
    answer('/device/workRecord/list', () =>
      envelope([
        workRecordDay([
          { recordTime: END - HOUR, actualGrainNum: 1, petId: 'unknown' },
        ]),
      ]),
    );

    const records = await client(skipped).dispensesBetween(FEEDER_SN, 0, END);

    assert.equal(records.length, 1);
    assert.deepEqual(skipped, []);
  });

  it('skips a record without a time and keeps the rest of its day', async () => {
    const skipped: SkippedItem[] = [];
    answer('/device/workRecord/list', () =>
      envelope([
        workRecordDay([
          { recordTime: END - HOUR, actualGrainNum: 1 },
          { recordTime: 'yesterday', actualGrainNum: 2 },
        ]),
      ]),
    );

    const records = await client(skipped).dispensesBetween(FEEDER_SN, 0, END);

    assert.deepEqual(
      records.map((record) => record.recordTime),
      [END - HOUR],
    );
    assert.deepEqual(
      skipped.map((item) => item.path),
      ['/data/0/workRecords/1/recordTime'],
    );
  });

  it('skips a day whose records are not a list and keeps the other days', async () => {
    const skipped: SkippedItem[] = [];
    answer('/device/workRecord/list', () =>
      envelope([
        { workRecords: { count: 1 } },
        workRecordDay([{ recordTime: END - HOUR, actualGrainNum: 1 }]),
      ]),
    );

    const records = await client(skipped).dispensesBetween(FEEDER_SN, 0, END);

    assert.equal(records.length, 1);
    assert.deepEqual(
      skipped.map((item) => item.path),
      ['/data/0/workRecords'],
    );
  });

  it('counts a skipped record towards a full page', async () => {
    // One record of a full page is unreadable; the page is still full, so
    // the window moves back past the readable ones and asks again.
    const fullPage = Array.from(
      { length: PETLIBRO_WORK_RECORD_PAGE_SIZE },
      (_, i) => ({ recordTime: i === 0 ? 'now' : END - i * HOUR }),
    );
    const pages = [[workRecordDay(fullPage)], []];
    const cloud = petLibroCloud({
      '/device/workRecord/list': () => envelope(pages.shift() ?? []),
    });
    mock.method(globalThis, 'fetch', cloud.fetchImpl);

    const records = await client().dispensesBetween(FEEDER_SN, 0, END);

    assert.equal(records.length, PETLIBRO_WORK_RECORD_PAGE_SIZE - 1);
    assert.equal(cloud.seen.length, 2);
  });
});
