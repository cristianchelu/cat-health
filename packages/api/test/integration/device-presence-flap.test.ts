import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import type { DeviceConnectivityEventData } from '../../src/domain/events.ts';
import { EventBus } from '../../src/services/devices/EventBus.ts';
import { DevicePresence } from '../../src/services/devices/DevicePresence.ts';
import { recordDeviceEvent } from '../../src/services/events/recordDeviceEvent.ts';
import { insertDevice, insertProviderAccount } from '../helpers/fixtures.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

/** The anti-flap delay `reportOffline` arms, plus a margin. */
const PAST_OFFLINE_EVENT_DELAY_MS = 60_001;

type StoredTransition = Pick<
  DeviceConnectivityEventData,
  'state' | 'previous_state'
>;

describe('DevicePresence on a flapping link', () => {
  let ctx: TestDbContext;
  let accountId: number;

  before(async () => {
    ctx = await createTestDb();
    const account = await insertProviderAccount(ctx.db, {
      provider: 'esphome',
      name: 'Home LAN',
    });
    accountId = account.id;
  });

  after(async () => {
    await destroyTestDb(ctx);
  });

  /** Each test owns its device, so the rows it reads back are its own. */
  async function setup(externalId: string) {
    const device = await insertDevice(ctx.db, {
      provider_account_id: accountId,
      name: 'Hallway bowl',
      type: 'water_fountain',
      external_id: externalId,
    });
    const deps = { db: ctx.db, eventBus: new EventBus() };
    const presence = new DevicePresence({
      ...deps,
      recordDeviceEvent: (input) => recordDeviceEvent(deps, input),
    });
    // Connectivity events are suppressed until hydration completes.
    await presence.hydrateAll();
    return { deviceId: device.id, presence };
  }

  async function storedTransitions(
    deviceId: number,
  ): Promise<StoredTransition[]> {
    const rows = await ctx.db
      .selectFrom('event')
      .select('data')
      .where('device_id', '=', deviceId)
      .orderBy('timestamp')
      .orderBy('id')
      .execute();
    return rows.flatMap((row) =>
      row.data.type === 'device_connectivity'
        ? [{ state: row.data.state, previous_state: row.data.previous_state }]
        : [],
    );
  }

  /** Lets the fire-and-forget event writes reach the database. */
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  it('stores nothing for drops that recover inside the anti-flap window', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { deviceId, presence } = await setup('flap-short');

    presence.reportOnline(deviceId);
    for (let i = 0; i < 50; i++) {
      presence.reportOffline(deviceId);
      t.mock.timers.tick(2_000);
      presence.reportOnline(deviceId);
      t.mock.timers.tick(15_000);
    }
    t.mock.timers.tick(PAST_OFFLINE_EVENT_DELAY_MS);
    await settle();

    assert.deepEqual(await storedTransitions(deviceId), [
      { state: 'online', previous_state: 'unknown' },
    ]);
  });

  it('stores a drop that outlasts the window as one offline and one online', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { deviceId, presence } = await setup('flap-long');

    presence.reportOnline(deviceId);
    presence.reportOffline(deviceId);
    t.mock.timers.tick(PAST_OFFLINE_EVENT_DELAY_MS);
    presence.reportOnline(deviceId);
    await settle();

    assert.deepEqual(await storedTransitions(deviceId), [
      { state: 'online', previous_state: 'unknown' },
      { state: 'offline', previous_state: 'online' },
      { state: 'online', previous_state: 'offline' },
    ]);
  });

  it('collapses the drop a connect reports before its first session', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { deviceId, presence } = await setup('flap-restart');

    // A controller's `connect()` reports offline before dialling, so a process
    // restart replays offline-then-online for a device that never left.
    presence.reportOnline(deviceId);
    presence.reportOffline(deviceId);
    presence.reportOnline(deviceId);
    await settle();

    assert.deepEqual(await storedTransitions(deviceId), [
      { state: 'online', previous_state: 'unknown' },
    ]);
  });

  it('records the online after resume against the state it was resumed in', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { deviceId, presence } = await setup('flap-resume');

    presence.reportOnline(deviceId);
    presence.forget(deviceId);
    await presence.resume(deviceId);
    presence.reportOffline(deviceId);
    presence.reportOnline(deviceId);
    await settle();

    assert.deepEqual(await storedTransitions(deviceId), [
      { state: 'online', previous_state: 'unknown' },
      { state: 'online', previous_state: 'unknown' },
    ]);
  });
});
