import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';

import type { EventChanges } from '../../src/database/types/EventHistoryTable.ts';
import { loadHistory } from '../../src/services/history/eventHistory.ts';
import {
  insertDevice,
  insertFood,
  insertFoodIntakeEvent,
  insertLitterboxEvent,
  insertPet,
  insertProviderAccount,
  insertWeightMeasurementEvent,
} from '../helpers/fixtures.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

describe('what a person saves on an event', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let deviceId: number;
  let jazz: number;
  let luna: number;

  before(async () => {
    ctx = await createTestDb();
    app = await createTestApp(ctx);
    const account = await insertProviderAccount(ctx.db);
    deviceId = (
      await insertDevice(ctx.db, {
        provider_account_id: account.id,
        type: 'litterbox',
      })
    ).id;
    jazz = (await insertPet(ctx.db, { name: 'Jazz' })).id;
    luna = (await insertPet(ctx.db, { name: 'Luna' })).id;
  });

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
  });

  const patch = async (id: number, payload: object, status = 200) => {
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/events/${id}`,
      payload,
    });
    assert.equal(res.statusCode, status, res.body);
  };

  /** What each line of an event's history changed. */
  const lines = async (id: number): Promise<[string, EventChanges?][]> =>
    (await loadHistory(ctx.db, id)).map(({ action, result }) => [
      action,
      result.changes,
    ]);

  const visitWithWeight = async () => {
    const visit = await insertLitterboxEvent(ctx.db, {
      pet_id: jazz,
      attributed_by: 'weight',
      device_id: deviceId,
      elimination_type: 'urination',
    });
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: jazz,
      device_id: deviceId,
      parent_event_id: visit.id,
      weight: 4200,
    });
    return visit;
  };

  it('is one line, whatever it changed, after the event as it was', async () => {
    const visit = await visitWithWeight();

    await patch(visit.id, {
      pet_id: luna,
      caused_by: 'pet',
      data: { ...visit.data, elimination_type: 'defecation' },
      cat_weight_g: 3900,
      human_reviewed: true,
    });

    const [first, edit, ...rest] = await lines(visit.id);
    assert.deepEqual(rest, []);
    assert.equal(first?.[0], 'first');
    assert.deepEqual(first?.[1]?.who, {
      pet_id: jazz,
      caused_by: 'pet',
      attributed_by: 'weight',
    });
    assert.equal(first?.[1]?.data?.elimination_type, 'urination');
    assert.deepEqual(first?.[1]?.cat_weight, { grams: 4200, reviewed: false });
    assert.deepEqual(edit, [
      'edit',
      {
        who: { pet_id: luna, caused_by: 'pet', attributed_by: 'manual' },
        reviewed: true,
        data: { elimination_type: 'defecation' },
        cat_weight: { grams: 3900, reviewed: true },
      },
    ]);
  });

  it('counts confirming a guessed cat as a change', async () => {
    const visit = await visitWithWeight();

    await patch(visit.id, { pet_id: jazz, caused_by: 'pet' });

    assert.deepEqual((await lines(visit.id)).at(-1), [
      'edit',
      { who: { pet_id: jazz, caused_by: 'pet', attributed_by: 'manual' } },
    ]);
  });

  it('adds nothing when nothing changed', async () => {
    const visit = await visitWithWeight();
    await patch(visit.id, { note: 'odd one', human_reviewed: true });
    const saved = await lines(visit.id);

    await patch(visit.id, {
      note: 'odd one',
      human_reviewed: true,
      data: visit.data,
    });

    assert.deepEqual(await lines(visit.id), saved);
  });

  it('keeps the calories that followed from the grams', async () => {
    const food = await insertFood(ctx.db, { calories_per_100g: 100 });
    const meal = await insertFoodIntakeEvent(ctx.db, {
      pet_id: jazz,
      amount: 30,
      food_type: 'wet',
      food_id: food.id,
      nutrients: { calories: 30 },
    });

    await patch(meal.id, {
      data: { ...meal.data, amount: 20 },
    });

    const [first, edit] = await lines(meal.id);
    assert.deepEqual(first?.[1]?.data?.nutrients, { calories: 30 });
    assert.equal(edit?.[1]?.data?.amount, 20);
    // The kitchen's food is a tenth water.
    assert.deepEqual(edit?.[1]?.data?.nutrients, {
      calories: 20,
      moisture_ml: 2,
    });
  });

  it('writes a food that was taken off the meal as gone', async () => {
    const food = await insertFood(ctx.db, { calories_per_100g: 100 });
    const meal = await insertFoodIntakeEvent(ctx.db, {
      pet_id: jazz,
      amount: 30,
      food_type: 'wet',
      food_id: food.id,
      nutrients: { calories: 30 },
    });

    await patch(meal.id, {
      data: { type: 'food_intake', food_type: 'unknown', food_id: null },
    });

    const edit = (await lines(meal.id)).at(-1);
    assert.deepEqual(edit?.[1]?.data_removed?.toSorted(), [
      'food_id',
      'nutrients',
    ]);
  });

  it('marks the first values of an event touched before there was a history', async () => {
    const visit = await insertLitterboxEvent(ctx.db, {
      pet_id: jazz,
      device_id: deviceId,
      human_reviewed: true,
    });

    await patch(visit.id, { note: 'again' });

    const [first] = await loadHistory(ctx.db, visit.id);
    assert.equal(first?.result.before_history, true);
  });

  describe('as the cat weight of a visit', () => {
    const weights = async (visitId: number) =>
      (
        await ctx.db
          .selectFrom('event')
          .select(['data', 'pet_id'])
          .where('parent_event_id', '=', visitId)
          .execute()
      ).map(({ data, pet_id }) => [
        data.type === 'weight_measurement' && data.weight,
        pet_id,
      ]);

    it('gives the cat a weight the box never took', async () => {
      const visit = await insertLitterboxEvent(ctx.db, {
        pet_id: luna,
        device_id: deviceId,
      });

      await patch(visit.id, { cat_weight_g: 4100 });

      assert.deepEqual(await weights(visit.id), [[4100, luna]]);
    });

    it('moves with a cat named in the same save', async () => {
      const visit = await visitWithWeight();

      await patch(visit.id, { pet_id: luna, cat_weight_g: 4100 });

      assert.deepEqual(await weights(visit.id), [[4100, luna]]);
    });

    it('is refused on an event no cat was weighed in', async () => {
      const meal = await insertFoodIntakeEvent(ctx.db, {
        pet_id: jazz,
        amount: 30,
        food_type: 'wet',
      });

      await patch(meal.id, { cat_weight_g: 4100 }, 400);
    });

    it('is refused past the visit it belongs to', async () => {
      const visit = await visitWithWeight();
      const weight = await ctx.db
        .selectFrom('event')
        .select('id')
        .where('parent_event_id', '=', visit.id)
        .executeTakeFirstOrThrow();

      await patch(
        weight.id,
        { data: { type: 'weight_measurement', weight: 4000 } },
        409,
      );

      assert.deepEqual(await weights(visit.id), [[4200, jazz]]);
    });
  });
});
