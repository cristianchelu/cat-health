import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import {
  insertDevice,
  insertFoodIntakeEvent,
  insertLitterboxEvent,
  insertPet,
  insertPetPresenceEvent,
  insertProviderAccount,
  insertWaterIntakeEvent,
  insertWeightMeasurementEvent,
} from '../helpers/fixtures.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';
import { attributionColumns } from '../../src/domain/eventAttribution.ts';
import { saveDietaryNeeds } from '../../src/services/nutrition/dietaryNeeds.ts';
import {
  loadPetStatuses,
  type PetStatus,
} from '../../src/services/pets/petStatus.ts';

const at = (iso: string) => new Date(iso);

/** 10:00 in New York, where the day began at 05:00 UTC. */
const NOW = at('2026-11-10T15:00:00Z');
const AT = { now: NOW, timezone: 'America/New_York' };
const LOCAL_MIDNIGHT = at('2026-11-10T05:00:00Z');
/** On today's UTC date, and still yesterday evening in New York. */
const LAST_NIGHT = at('2026-11-10T02:00:00Z');
const THIS_MORNING = at('2026-11-10T12:00:00Z');

describe('pet status readers', () => {
  let ctx: TestDbContext;
  let mochi: number;

  before(async () => {
    ctx = await createTestDb();
  });

  after(async () => {
    await destroyTestDb(ctx);
  });

  beforeEach(async () => {
    await ctx.db.deleteFrom('event_record').execute();
    await ctx.db.deleteFrom('pet').execute();
    await ctx.db.deleteFrom('device').execute();
    await ctx.db.deleteFrom('provider_account').execute();
    mochi = (await insertPet(ctx.db, { name: 'Mochi', breed: 'Birman' })).id;
  });

  async function statusOf(petId: number): Promise<PetStatus | undefined> {
    const statuses = await loadPetStatuses(ctx.db, AT);
    return statuses.find((status) => status.petId === petId);
  }

  async function sourcesOf(petId: number) {
    return (await statusOf(petId))?.sources;
  }

  async function insertDeviceOfType(
    type: 'feeder' | 'water_fountain',
  ): Promise<number> {
    const account = await insertProviderAccount(ctx.db);
    return (
      await insertDevice(ctx.db, { provider_account_id: account.id, type })
    ).id;
  }

  async function insertLitterbox(enabled: 0 | 1 = 1): Promise<number> {
    const account = await insertProviderAccount(ctx.db);
    const device = await insertDevice(ctx.db, {
      provider_account_id: account.id,
      type: 'litterbox',
      enabled,
    });
    return device.id;
  }

  describe('loadPetStatuses', () => {
    it('names the pet and the local midnight its day counts from', async () => {
      const status = await statusOf(mochi);

      assert.deepEqual(
        [status?.name, status?.breed, status?.dayStart],
        ['Mochi', 'Birman', LOCAL_MIDNIGHT],
      );
    });

    it('leaves out a closed profile', async () => {
      await insertPetPresenceEvent(ctx.db, {
        pet_id: mochi,
        state: 'away',
        context: 'profile_closed',
        timestamp: LAST_NIGHT,
      });

      assert.equal(await statusOf(mochi), undefined);
    });

    it('has no presence before the first record', async () => {
      const status = await statusOf(mochi);

      assert.equal(status?.presence, null);
    });

    it('reports where the pet is and since when', async () => {
      await insertPetPresenceEvent(ctx.db, {
        pet_id: mochi,
        state: 'away',
        context: 'vet',
        timestamp: THIS_MORNING,
      });

      const status = await statusOf(mochi);

      assert.deepEqual(status?.presence, {
        state: 'away',
        context: 'vet',
        since: THIS_MORNING,
      });
    });

    it("leaves last night's litterbox visit out of today's counts", async () => {
      await insertLitterboxEvent(ctx.db, {
        pet_id: mochi,
        elimination_type: 'urination',
        timestamp: LAST_NIGHT,
      });
      await insertLitterboxEvent(ctx.db, {
        pet_id: mochi,
        elimination_type: 'both',
        timestamp: THIS_MORNING,
      });

      const status = await statusOf(mochi);

      assert.deepEqual(
        [
          status?.litterbox.visitsToday,
          status?.litterbox.urinationsToday,
          status?.litterbox.defecationsToday,
        ],
        [1, 1, 1],
      );
    });

    it('keeps a last time from before today', async () => {
      await insertLitterboxEvent(ctx.db, {
        pet_id: mochi,
        elimination_type: 'defecation',
        timestamp: LAST_NIGHT,
      });
      await insertLitterboxEvent(ctx.db, {
        pet_id: mochi,
        elimination_type: 'urination',
        timestamp: THIS_MORNING,
      });

      const status = await statusOf(mochi);

      assert.deepEqual(
        [
          status?.litterbox.lastVisitAt,
          status?.litterbox.lastUrinationAt,
          status?.litterbox.lastDefecationAt,
        ],
        [THIS_MORNING, THIS_MORNING, LAST_NIGHT],
      );
    });

    it('counts a visit with both as her last urination and defecation', async () => {
      await insertLitterboxEvent(ctx.db, {
        pet_id: mochi,
        elimination_type: 'urination',
        timestamp: LAST_NIGHT,
      });
      await insertLitterboxEvent(ctx.db, {
        pet_id: mochi,
        elimination_type: 'both',
        timestamp: THIS_MORNING,
      });
      await insertLitterboxEvent(ctx.db, {
        pet_id: mochi,
        elimination_type: 'no_elimination',
        timestamp: NOW,
      });

      const status = await statusOf(mochi);

      assert.deepEqual(
        [
          status?.litterbox.lastVisitAt,
          status?.litterbox.lastUrinationAt,
          status?.litterbox.lastDefecationAt,
        ],
        [NOW, THIS_MORNING, THIS_MORNING],
      );
    });

    it("totals today's water and leaves last night's out", async () => {
      await insertWaterIntakeEvent(ctx.db, {
        pet_id: mochi,
        amount: 40,
        timestamp: LAST_NIGHT,
      });
      await insertWaterIntakeEvent(ctx.db, {
        pet_id: mochi,
        amount: 25,
        timestamp: THIS_MORNING,
      });

      const status = await statusOf(mochi);

      assert.deepEqual(
        [status?.water.mlToday, status?.water.lastDrinkAt],
        [25, THIS_MORNING],
      );
    });

    it("counts a meal's moisture as water without calling it a drink", async () => {
      await ctx.db
        .insertInto('event_record')
        .values({
          ...attributionColumns('pet', mochi, null),
          device_id: null,
          parent_event_id: null,
          timestamp: THIS_MORNING,
          recorded_at: NOW,
          data: { type: 'water_intake', amount: 30, source: 'food' },
          raw_data: null,
          human_reviewed: true,
        })
        .execute();

      const status = await statusOf(mochi);

      assert.deepEqual(
        [status?.water.mlToday, status?.water.lastDrinkAt],
        [30, null],
      );
    });

    it("keeps the drink before a meal's moisture as her last drink", async () => {
      await insertWaterIntakeEvent(ctx.db, {
        pet_id: mochi,
        amount: 25,
        timestamp: LAST_NIGHT,
      });
      await ctx.db
        .insertInto('event_record')
        .values({
          ...attributionColumns('pet', mochi, null),
          device_id: null,
          parent_event_id: null,
          timestamp: THIS_MORNING,
          recorded_at: NOW,
          data: { type: 'water_intake', amount: 30, source: 'food' },
          raw_data: null,
          human_reviewed: true,
        })
        .execute();

      const status = await statusOf(mochi);

      assert.equal(status?.water.lastDrinkAt?.getTime(), LAST_NIGHT.getTime());
    });

    it("totals today's meals in whole kilocalories", async () => {
      await insertFoodIntakeEvent(ctx.db, {
        pet_id: mochi,
        amount: 30,
        food_type: 'wet',
        nutrients: { calories: 80.4 },
        timestamp: LAST_NIGHT,
      });
      await insertFoodIntakeEvent(ctx.db, {
        pet_id: mochi,
        amount: 20,
        food_type: 'wet',
        nutrients: { calories: 25.6 },
        timestamp: THIS_MORNING,
      });

      const status = await statusOf(mochi);

      assert.deepEqual(
        [status?.food.kcalToday, status?.food.lastMealAt],
        [26, THIS_MORNING],
      );
    });

    it('reports the latest weigh-in in grams', async () => {
      await insertWeightMeasurementEvent(ctx.db, {
        pet_id: mochi,
        weight: 4100,
        timestamp: LAST_NIGHT,
      });
      await insertWeightMeasurementEvent(ctx.db, {
        pet_id: mochi,
        weight: 4150,
        timestamp: THIS_MORNING,
      });

      const status = await statusOf(mochi);

      assert.deepEqual(status?.weight, {
        grams: 4150,
        measuredAt: THIS_MORNING,
      });
    });

    it('has no bands for a pet never weighed', async () => {
      const status = await statusOf(mochi);

      assert.deepEqual([status?.food.band, status?.water.band], [null, null]);
    });

    it('carries the bands and target weight of the dietary needs', async () => {
      await insertWeightMeasurementEvent(ctx.db, {
        pet_id: mochi,
        weight: 4000,
        timestamp: LAST_NIGHT,
      });
      const needs = await saveDietaryNeeds(
        ctx.db,
        mochi,
        {
          food: { tracked: true, setting: { target: 180, tolerance: 10 } },
          // Per kilogram, and she weighs four.
          water: { tracked: true, setting: { target: 50, tolerance: 5 } },
          targetWeightG: 3900,
        },
        { ...AT, now: THIS_MORNING },
      );
      assert.ok(needs);

      const status = await statusOf(mochi);

      assert.deepEqual(
        [status?.food.band, status?.water.band, status?.targetWeightG],
        [{ lower: 170, upper: 190 }, { lower: 180, upper: 220 }, 3900],
      );
    });

    it('keeps the pets apart', async () => {
      const yuzu = (await insertPet(ctx.db, { name: 'Yuzu' })).id;
      await insertLitterboxEvent(ctx.db, {
        pet_id: yuzu,
        timestamp: THIS_MORNING,
      });

      const statuses = await loadPetStatuses(ctx.db, AT);

      assert.deepEqual(
        new Map(
          statuses.map((status) => [
            status.petId,
            status.litterbox.visitsToday,
          ]),
        ),
        new Map([
          [mochi, 0],
          [yuzu, 1],
        ]),
      );
    });
  });

  describe('pet fact sources', () => {
    it('always has presence, from the record itself', async () => {
      const sources = await sourcesOf(mochi);

      assert.deepEqual(sources?.presence, { deviceIds: [] });
    });

    it('has no food or water source once their tracking is switched off', async () => {
      await saveDietaryNeeds(
        ctx.db,
        mochi,
        {
          food: { tracked: false, setting: { preset: 'maintain' } },
          water: { tracked: false, setting: { preset: 'normal' } },
        },
        { ...AT, now: LAST_NIGHT },
      );

      const sources = await sourcesOf(mochi);

      assert.deepEqual([sources?.food, sources?.water], [null, null]);
    });

    it('has no food or water source with tracking on and nothing to report it', async () => {
      const sources = await sourcesOf(mochi);

      assert.deepEqual([sources?.food, sources?.water], [null, null]);
    });

    it('names the reachable feeder and fountain', async () => {
      const [feeder, fountain] = [
        await insertDeviceOfType('feeder'),
        await insertDeviceOfType('water_fountain'),
      ];

      const sources = await sourcesOf(mochi);

      assert.deepEqual(
        [sources?.food, sources?.water],
        [{ deviceIds: [feeder] }, { deviceIds: [fountain] }],
      );
    });

    it('has a water source once a drink is on record, with no fountain', async () => {
      await ctx.db
        .insertInto('event_record')
        .values({
          ...attributionColumns('pet', mochi, null),
          device_id: null,
          parent_event_id: null,
          timestamp: LAST_NIGHT,
          recorded_at: NOW,
          data: { type: 'water_intake', amount: 20 },
          raw_data: null,
          human_reviewed: true,
        })
        .execute();

      const sources = await sourcesOf(mochi);

      assert.deepEqual(sources?.water, { deviceIds: [] });
    });

    it('has no weight source for a pet never weighed', async () => {
      const sources = await sourcesOf(mochi);

      assert.equal(sources?.weight, null);
    });

    it('names the device that took the latest weigh-in', async () => {
      const litterbox = await insertLitterbox();
      await insertWeightMeasurementEvent(ctx.db, {
        pet_id: mochi,
        weight: 4100,
        timestamp: LAST_NIGHT,
      });
      await insertWeightMeasurementEvent(ctx.db, {
        pet_id: mochi,
        weight: 4150,
        device_id: litterbox,
        timestamp: THIS_MORNING,
      });

      const sources = await sourcesOf(mochi);

      assert.deepEqual(sources?.weight, { deviceIds: [litterbox] });
    });

    it('names the reachable litterboxes', async () => {
      const litterbox = await insertLitterbox();

      const sources = await sourcesOf(mochi);

      assert.deepEqual(sources?.litterbox, { deviceIds: [litterbox] });
    });

    it('has no litterbox source while the only litterbox is switched off', async () => {
      await insertLitterbox(0);

      const sources = await sourcesOf(mochi);

      assert.equal(sources?.litterbox, null);
    });
  });
});
