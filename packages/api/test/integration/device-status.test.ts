import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { DEVICE_SIGNAL_KEYS } from 'shared';

import {
  insertDevice,
  insertLitterboxEvent,
  insertProviderAccount,
} from '../helpers/fixtures.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';
import {
  loadDeviceStatuses,
  type DeviceStatusSources,
} from '../../src/services/devices/deviceStatus.ts';
import { percentSignal } from '../../src/services/devices/signalBuilders.ts';
import type { DeviceController } from '../../src/services/devices/types.ts';

const HOUR = 3_600_000;
const NOW = Date.now();
const LAST_SEEN_MS = NOW - HOUR;

const BATTERY = percentSignal(
  { key: DEVICE_SIGNAL_KEYS.BATTERY, icon: 'battery' },
  80,
);

function controllerFor(deviceId: number): DeviceController {
  return {
    deviceId,
    connect: async () => {},
    disconnect: async () => {},
    getStatus: () => 'online',
    getSignals: () => [BATTERY],
  };
}

describe('loadDeviceStatuses', () => {
  let ctx: TestDbContext;
  let accountId: number;

  before(async () => {
    ctx = await createTestDb();
  });

  after(async () => {
    await destroyTestDb(ctx);
  });

  beforeEach(async () => {
    await ctx.db.deleteFrom('event_record').execute();
    await ctx.db.deleteFrom('device').execute();
    await ctx.db.deleteFrom('provider_account').execute();
    accountId = (await insertProviderAccount(ctx.db)).id;
  });

  function load(overrides: Partial<DeviceStatusSources> = {}) {
    return loadDeviceStatuses(ctx.db, {
      presence: {
        getSnapshot: async () => ({
          status: 'online',
          lastSeenMs: LAST_SEEN_MS,
        }),
      },
      getController: () => undefined,
      now: NOW,
      onControllerError: () => {},
      ...overrides,
    });
  }

  it('describes a reachable device', async () => {
    const fountain = await insertDevice(ctx.db, {
      provider_account_id: accountId,
      name: 'Kitchen fountain',
      type: 'water_fountain',
    });

    const [reading] = await load();

    assert.deepEqual(
      [
        reading.id,
        reading.name,
        reading.type,
        reading.status,
        reading.lastSeenMs,
      ],
      [
        fountain.id,
        'Kitchen fountain',
        'water_fountain',
        'online',
        LAST_SEEN_MS,
      ],
    );
  });

  it('adds the deposits since the last scoop to a litterbox', async () => {
    const litterbox = await insertDevice(ctx.db, {
      provider_account_id: accountId,
      type: 'litterbox',
    });
    await insertLitterboxEvent(ctx.db, {
      device_id: litterbox.id,
      pet_id: null,
      elimination_type: 'both',
      elimination_weight: 55,
      timestamp: new Date(NOW - 2 * HOUR),
    });

    const [reading] = await load();
    const waste = reading.signals.find(
      (signal) => signal.key === DEVICE_SIGNAL_KEYS.WASTE_SINCE_SCOOP,
    );

    assert.deepEqual(
      [waste?.value, waste?.display],
      [
        { kind: 'number', value: 55, unit: 'g' },
        { kind: 'pips', of: 8, pips: ['urination', 'defecation'] },
      ],
    );
  });

  it("carries the signals of the device's controller", async () => {
    await insertDevice(ctx.db, {
      provider_account_id: accountId,
      type: 'feeder',
    });

    const [reading] = await load({
      getController: (device) => controllerFor(device.id),
    });

    assert.ok(reading.signals.includes(BATTERY));
  });

  it('leaves out a device that is switched off', async () => {
    await insertDevice(ctx.db, {
      provider_account_id: accountId,
      enabled: 0,
    });

    assert.deepEqual(await load(), []);
  });

  it('leaves out the devices of an account that is switched off', async () => {
    const dormant = await insertProviderAccount(ctx.db, { enabled: 0 });
    await insertDevice(ctx.db, { provider_account_id: dormant.id });

    assert.deepEqual(await load(), []);
  });

  it('names the device whose controller failed and marks it in error', async () => {
    const device = await insertDevice(ctx.db, {
      provider_account_id: accountId,
    });
    const failure = new Error('bad config');
    const failures: [number, unknown][] = [];

    const [reading] = await load({
      getController: () => {
        throw failure;
      },
      onControllerError: (deviceId, error) => failures.push([deviceId, error]),
    });

    assert.deepEqual(
      [reading.status, failures],
      ['error', [[device.id, failure]]],
    );
  });
});
