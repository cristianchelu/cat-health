import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import type {
  DeleteEventResponseDTO,
  GetEventDTO,
  GetEventHistoryResponseDTO,
  PatchEventResponseDTO,
  PostEventUndoResponseDTO,
} from 'shared';

import { recordAnswer } from '../../src/services/history/changeEvent.ts';
import { insertLines } from '../../src/services/history/eventHistory.ts';
import {
  insertDevice,
  insertFood,
  insertFoodIntakeEvent,
  insertLitterboxEvent,
  insertPet,
  insertPetPresenceEvent,
  insertProviderAccount,
  insertWeightMeasurementEvent,
} from '../helpers/fixtures.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

describe('undoing what a person saved on an event', () => {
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

  const send = async (
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    payload?: object,
  ) => {
    const res = await app.inject({
      method,
      url: `/api/events/${url}`,
      ...(payload ? { payload } : {}),
    });
    assert.equal(res.statusCode, 200, res.body);
    return res;
  };
  const patch = (id: number, payload: object) =>
    send('PATCH', String(id), payload);
  const remove = (id: number) => send('DELETE', String(id));
  const historyOf = async (id: number) =>
    (await send('GET', `${id}/history`)).json<GetEventHistoryResponseDTO>();
  const eventNow = async (id: number) =>
    (await send('GET', String(id))).json<GetEventDTO>();
  const undo = async (id: number) => {
    const { undo_id } = await historyOf(id);
    const res = await send('POST', `${id}/undo`, { target_id: undo_id });
    return res.json<PostEventUndoResponseDTO>().event;
  };
  const redo = async (id: number) => {
    const { redo_id } = await historyOf(id);
    const res = await send('POST', `${id}/redo`, { target_id: redo_id });
    return res.json<PostEventUndoResponseDTO>().event;
  };

  const guessedVisit = () =>
    insertLitterboxEvent(ctx.db, {
      pet_id: jazz,
      attributed_by: 'weight',
      device_id: deviceId,
      elimination_type: 'urination',
    });
  const weigh = (visitId: number, weight: number) =>
    insertWeightMeasurementEvent(ctx.db, {
      pet_id: jazz,
      device_id: deviceId,
      parent_event_id: visitId,
      weight,
    });
  const isListed = async (id: number) => {
    const row = await ctx.db
      .selectFrom('event')
      .select('id')
      .where('id', '=', id)
      .executeTakeFirst();
    return row !== undefined;
  };

  it('puts back the cat and how it was decided', async () => {
    const visit = await guessedVisit();
    await patch(visit.id, { pet_id: luna });

    const event = await undo(visit.id);

    assert.equal(event?.pet_id, jazz);
    assert.equal(event?.attributed_by, 'weight');
  });

  it('takes back one save at a time, latest first', async () => {
    const visit = await guessedVisit();
    await patch(visit.id, { note: 'first' });
    await patch(visit.id, { note: 'second' });

    assert.equal((await undo(visit.id))?.note, 'first');
    assert.equal((await undo(visit.id))?.note, null);
    assert.equal((await historyOf(visit.id)).undo_id, null);
  });

  it('puts an undone save back', async () => {
    const visit = await guessedVisit();
    await patch(visit.id, { note: 'kept' });
    await undo(visit.id);

    assert.equal((await redo(visit.id))?.note, 'kept');
  });

  it('offers no redo once something new is saved', async () => {
    const visit = await guessedVisit();
    await patch(visit.id, { note: 'old' });
    await undo(visit.id);
    await patch(visit.id, { note: 'new' });

    assert.equal((await historyOf(visit.id)).redo_id, null);
  });

  it('refuses a second click on the same undo', async () => {
    const visit = await guessedVisit();
    await patch(visit.id, { note: 'first' });
    await patch(visit.id, { note: 'second' });
    const { undo_id } = await historyOf(visit.id);
    await send('POST', `${visit.id}/undo`, { target_id: undo_id });

    const again = await app.inject({
      method: 'POST',
      url: `/api/events/${visit.id}/undo`,
      payload: { target_id: undo_id },
    });

    assert.equal(again.statusCode, 409);
    assert.equal((await eventNow(visit.id)).note, 'first');
  });

  it('names the save each edit made, which an undo then takes back', async () => {
    const visit = await guessedVisit();
    const edited = await patch(visit.id, { pet_id: luna });
    const { save_id } = edited.json<PatchEventResponseDTO>();

    await send('POST', `${visit.id}/undo`, { target_id: save_id });

    assert.equal((await eventNow(visit.id)).pet_id, jazz);
  });

  it('names no save where an edit changed nothing', async () => {
    const visit = await guessedVisit();
    await patch(visit.id, { pet_id: luna });
    const again = await patch(visit.id, { pet_id: luna });

    assert.equal(again.json<PatchEventResponseDTO>().save_id, null);
  });

  it('refuses to undo an edit that another followed', async () => {
    const visit = await guessedVisit();
    const edited = await patch(visit.id, { pet_id: luna });
    const { save_id } = edited.json<PatchEventResponseDTO>();
    await patch(visit.id, { note: 'Saw it was Luna' });

    const res = await app.inject({
      method: 'POST',
      url: `/api/events/${visit.id}/undo`,
      payload: { target_id: save_id },
    });

    assert.equal(res.statusCode, 409);
    assert.equal((await eventNow(visit.id)).pet_id, luna);
  });

  it('shows what a machine said after the save', async () => {
    const visit = await guessedVisit();
    const answer = (petId: number) => ({
      source: 'server' as const,
      analyzer: 'mock-analyzer',
      result: { candidates: [petId] },
    });
    await recordAnswer(ctx.db, visit.id, answer(jazz));
    await patch(visit.id, { pet_id: null, caused_by: 'unknown' });
    await recordAnswer(ctx.db, visit.id, answer(luna));
    assert.equal((await eventNow(visit.id)).pet_id, null);

    assert.equal((await undo(visit.id))?.pet_id, luna);
  });

  it('shows the last of several values a machine gave after the save', async () => {
    const visit = await guessedVisit();
    const wasteReads = (grams: number) =>
      recordAnswer(ctx.db, visit.id, {
        source: 'device',
        analyzer: 'mock-box 1.0',
        result: { changes: { data: { elimination_weight: grams } } },
      });
    await patch(visit.id, {
      data: { type: 'litterbox_use', elimination_weight: 25 },
    });
    await wasteReads(31);
    await wasteReads(33);

    const event = await undo(visit.id);

    assert.ok(event?.data.type === 'litterbox_use');
    assert.equal(event.data.elimination_weight, 33);
  });

  it('offers no undo of a save whose earlier values were never kept', async () => {
    const visit = await guessedVisit();
    await insertLines(ctx.db, visit.id, [
      {
        source: 'person',
        analyzer: 'manual',
        action: 'edit',
        result: { elimination_type: 'urination' },
      },
    ]);
    await patch(visit.id, { note: 'new' });
    await undo(visit.id);

    assert.equal((await historyOf(visit.id)).undo_id, null);
  });

  it('of a trip is refused once the profile is closed', async () => {
    const pet = await insertPet(ctx.db, { name: 'Closed Later' });
    const trip = await insertPetPresenceEvent(ctx.db, {
      pet_id: pet.id,
      timestamp: new Date('2026-11-01T10:00:00.000Z'),
      state: 'away',
    });
    await patch(trip.id, { data: { type: 'pet_presence', state: 'outside' } });
    await insertPetPresenceEvent(ctx.db, {
      pet_id: pet.id,
      timestamp: new Date('2026-11-02T10:00:00.000Z'),
      state: 'away',
      context: 'profile_closed',
    });
    const { undo_id } = await historyOf(trip.id);

    const res = await app.inject({
      method: 'POST',
      url: `/api/events/${trip.id}/undo`,
      payload: { target_id: undo_id },
    });

    assert.equal(res.statusCode, 409);
    assert.deepEqual((await eventNow(trip.id)).data, {
      type: 'pet_presence',
      state: 'outside',
    });
  });

  it('is not sure of a cat deleted since', async () => {
    const gone = (await insertPet(ctx.db, { name: 'Gone' })).id;
    const visit = await insertLitterboxEvent(ctx.db, {
      pet_id: gone,
      attributed_by: 'weight',
      device_id: deviceId,
    });
    await patch(visit.id, { pet_id: luna });
    await ctx.db.deleteFrom('pet').where('id', '=', gone).execute();

    const event = await undo(visit.id);

    assert.equal(event?.pet_id, null);
    assert.equal(event?.caused_by, 'unknown');
  });

  it('puts back a weight a person removed', async () => {
    const visit = await guessedVisit();
    await weigh(visit.id, 4200);
    await patch(visit.id, { cat_weight_g: null });
    await undo(visit.id);

    const weights = await ctx.db
      .selectFrom('event')
      .select('data')
      .where('parent_event_id', '=', visit.id)
      .execute();
    assert.deepEqual(
      weights.map(({ data }) => data),
      [{ type: 'weight_measurement', weight: 4200 }],
    );
  });

  it("puts back a meal's calories, though its food changed since", async () => {
    const food = await insertFood(ctx.db, { calories_per_100g: 100 });
    const meal = await insertFoodIntakeEvent(ctx.db, {
      pet_id: jazz,
      food_type: 'wet',
      food_id: food.id,
      amount: 30,
      nutrients: { calories: 30 },
    });
    await patch(meal.id, {
      data: {
        type: 'food_intake',
        food_type: 'wet',
        food_id: food.id,
        amount: 20,
      },
    });
    await ctx.db
      .updateTable('food')
      .set({ calories_per_100g: 500 })
      .where('id', '=', food.id)
      .execute();

    const event = await undo(meal.id);

    assert.ok(event?.data.type === 'food_intake');
    assert.equal(event.data.amount, 30);
    assert.equal(event.data.nutrients?.calories, 30);
  });

  describe('a delete', () => {
    it('brings the event back with what hung from it', async () => {
      const visit = await guessedVisit();
      const weight = await weigh(visit.id, 4200);
      await remove(visit.id);

      const event = await undo(visit.id);

      assert.equal(event?.id, visit.id);
      assert.equal(await isListed(weight.id), true);
    });

    it('names the save an undo takes back', async () => {
      const visit = await guessedVisit();
      const deleted = await remove(visit.id);
      const { save_id } = deleted.json<DeleteEventResponseDTO>();

      await send('POST', `${visit.id}/undo`, { target_id: save_id });

      assert.equal(await isListed(visit.id), true);
    });

    it('leaves deleted what was deleted before it', async () => {
      const meal = await insertFoodIntakeEvent(ctx.db, {
        pet_id: jazz,
        food_type: 'wet',
        amount: 30,
      });
      const part = await insertFoodIntakeEvent(ctx.db, {
        pet_id: jazz,
        food_type: 'dry',
        amount: 5,
      });
      await ctx.db
        .updateTable('event_record')
        .set({
          parent_event_id: meal.id,
          deleted_at: new Date('2026-12-01T10:00:00.000Z'),
        })
        .where('id', '=', part.id)
        .execute();
      await remove(meal.id);
      await undo(meal.id);

      assert.equal(await isListed(meal.id), true);
      assert.equal(await isListed(part.id), false);
    });

    it('cannot be undone under an event deleted since', async () => {
      const meal = await insertFoodIntakeEvent(ctx.db, {
        pet_id: jazz,
        food_type: 'wet',
        amount: 30,
      });
      const part = await insertFoodIntakeEvent(ctx.db, {
        pet_id: jazz,
        food_type: 'dry',
        amount: 5,
      });
      await ctx.db
        .updateTable('event_record')
        .set({ parent_event_id: meal.id })
        .where('id', '=', part.id)
        .execute();
      await remove(part.id);
      await remove(meal.id);
      const { undo_id } = await historyOf(part.id);

      const res = await app.inject({
        method: 'POST',
        url: `/api/events/${part.id}/undo`,
        payload: { target_id: undo_id },
      });

      assert.equal(res.statusCode, 409);
      assert.equal(await isListed(part.id), false);
    });

    it('hides the event again when redone', async () => {
      const visit = await guessedVisit();
      await remove(visit.id);
      await undo(visit.id);

      assert.equal(await redo(visit.id), null);
      assert.equal(await isListed(visit.id), false);
    });

    it('is undone before the save it followed', async () => {
      const visit = await guessedVisit();
      await patch(visit.id, { note: 'seen' });
      await remove(visit.id);

      assert.equal((await undo(visit.id))?.note, 'seen');
      assert.equal((await undo(visit.id))?.note, null);
    });

    it('of a trip cannot be undone once the profile is closed', async () => {
      const pet = await insertPet(ctx.db, { name: 'Closed' });
      const trip = await insertPetPresenceEvent(ctx.db, {
        pet_id: pet.id,
        timestamp: new Date('2026-11-01T10:00:00.000Z'),
        state: 'away',
      });
      await remove(trip.id);
      await insertPetPresenceEvent(ctx.db, {
        pet_id: pet.id,
        timestamp: new Date('2026-11-02T10:00:00.000Z'),
        state: 'away',
        context: 'profile_closed',
      });
      const { undo_id } = await historyOf(trip.id);

      const res = await app.inject({
        method: 'POST',
        url: `/api/events/${trip.id}/undo`,
        payload: { target_id: undo_id },
      });

      assert.equal(res.statusCode, 409);
      assert.equal(await isListed(trip.id), false);
    });
  });

  it('answers 404 for an event that never was', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/events/999999/history',
    });
    assert.equal(res.statusCode, 404);
  });
});
