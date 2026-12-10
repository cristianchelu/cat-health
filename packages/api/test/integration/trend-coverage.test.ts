import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { computeUntrackedBuckets } from '../../src/services/analytics/trendCoverage.ts';
import { EventBus } from '../../src/services/devices/EventBus.ts';
import { recordDeviceEvent } from '../../src/services/events/recordDeviceEvent.ts';
import type { EventData } from '../../src/domain/events.ts';
import {
  insertDevice,
  insertPet,
  insertPetPresenceEvent,
  insertProviderAccount,
} from '../helpers/fixtures.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

/* The pet's own absences, read the same way as a device's outages: an
   "away" already in force when the window opens seeds it from day one. */

describe('coverage while the pet is away', () => {
  let ctx: TestDbContext;
  let petId: number;

  const day = (n: number, hour = 12) =>
    new Date(Date.UTC(2026, 5, n, hour, 0, 0));

  before(async () => {
    ctx = await createTestDb();
    const pet = await insertPet(ctx.db, { name: 'Travelling Cat' });
    petId = pet.id;

    await insertPetPresenceEvent(ctx.db, {
      pet_id: petId,
      state: 'away',
      context: 'travel',
      timestamp: day(2, 8),
    });
    await insertPetPresenceEvent(ctx.db, {
      pet_id: petId,
      state: 'home',
      timestamp: day(5, 18),
    });
  });

  after(async () => {
    await destroyTestDb(ctx);
  });

  async function untrackedDays(from: number, to: number): Promise<string[]> {
    const buckets = await computeUntrackedBuckets(ctx.db, {
      petId,
      deviceClass: 'water_fountain',
      range: { start: day(from, 0), end: day(to, 0) },
      resolution: 'day',
      timezone: 'UTC',
    });
    return [...buckets].sort();
  }

  it('hatches the trip, both ends inclusive', async () => {
    assert.deepEqual(await untrackedDays(1, 8), [
      '2026-06-02',
      '2026-06-03',
      '2026-06-04',
      '2026-06-05',
    ]);
  });

  it('seeds a trip already under way when the window opens', async () => {
    assert.deepEqual(await untrackedDays(4, 8), ['2026-06-04', '2026-06-05']);
  });

  it('sees nothing once the pet is back', async () => {
    assert.deepEqual(await untrackedDays(6, 8), []);
  });
});

describe('coverage while a device is already dark', () => {
  let ctx: TestDbContext;
  let petId: number;

  const day = (n: number, hour = 12) =>
    new Date(Date.UTC(2026, 5, n, hour, 0, 0));

  before(async () => {
    ctx = await createTestDb();
    const eventBus = new EventBus();
    petId = (await insertPet(ctx.db, { name: 'Thirsty Cat' })).id;
    const account = await insertProviderAccount(ctx.db, {
      provider: 'esphome',
    });
    const fountain = async (external_id: string) =>
      (
        await insertDevice(ctx.db, {
          provider_account_id: account.id,
          type: 'water_fountain',
          external_id,
        })
      ).id;
    const say = (deviceId: number, timestamp: Date, data: EventData) =>
      recordDeviceEvent(
        { db: ctx.db, eventBus },
        { deviceId, timestamp, data },
      );

    // Dark from day 3 until day 6: only its latest word before the window counts.
    const upstairs = await fountain('upstairs');
    await say(upstairs, day(1), {
      type: 'device_connectivity',
      state: 'online',
    });
    await say(upstairs, day(3), {
      type: 'device_connectivity',
      state: 'offline',
    });
    await say(upstairs, day(6), {
      type: 'device_connectivity',
      state: 'online',
    });

    // Switched on and heard from in the same millisecond: the later insert wins.
    const downstairs = await fountain('downstairs');
    await say(downstairs, day(1), {
      type: 'device_connectivity',
      state: 'offline',
    });
    await say(downstairs, day(2), { type: 'device_enablement', enabled: true });
    await say(downstairs, day(2), {
      type: 'device_connectivity',
      state: 'online',
    });
  });

  after(async () => {
    await destroyTestDb(ctx);
  });

  it('seeds each device from its own latest state before the window', async () => {
    const buckets = await computeUntrackedBuckets(ctx.db, {
      petId,
      deviceClass: 'water_fountain',
      range: { start: day(4, 0), end: day(8, 0) },
      resolution: 'day',
      timezone: 'UTC',
    });
    assert.deepEqual([...buckets].sort(), [
      '2026-06-04',
      '2026-06-05',
      '2026-06-06',
    ]);
  });
});
