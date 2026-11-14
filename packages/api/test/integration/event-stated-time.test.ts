import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import type { GetEventDTO } from 'shared';

import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';
import {
  insertDevice,
  insertFoodIntakeEvent,
  insertPet,
  insertProviderAccount,
  insertWeightMeasurementEvent,
} from '../helpers/fixtures.ts';

describe('stated event times', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let petId: number;
  let deviceId: number;

  before(async () => {
    ctx = await createTestDb();
    app = await createTestApp(ctx);
    petId = (await insertPet(ctx.db, { name: 'Clock' })).id;
    const account = await insertProviderAccount(ctx.db, {
      provider: 'esphome',
    });
    deviceId = (await insertDevice(ctx.db, { provider_account_id: account.id }))
      .id;
  });

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
  });

  const postWeight = (body: Record<string, unknown>) =>
    app.inject({
      method: 'POST',
      url: '/api/events',
      payload: {
        pet_id: petId,
        device_id: null,
        parent_event_id: null,
        human_verified: true,
        data: { type: 'weight_measurement', weight: 4200 },
        ...body,
      },
    });

  it('stores a day-precision time for a hand-logged weight', async () => {
    const res = await postWeight({
      timestamp: '2026-11-03T10:00:00.000Z',
      timestamp_precision: 'day',
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json<GetEventDTO>().timestamp_precision, 'day');
  });

  it('answers with the time the row was written', async () => {
    const res = await postWeight({ timestamp: '2020-01-01T10:00:00.000Z' });
    const recordedAt = res.json<GetEventDTO>().recorded_at;
    assert.ok(recordedAt !== null && recordedAt > '2026-01-01');
  });

  it('refuses a precision the type does not allow', async () => {
    const res = await postWeight({ timestamp_precision: 'month' });
    assert.equal(res.statusCode, 400);
  });

  it('refuses a rough time on a device reading', async () => {
    const res = await postWeight({
      device_id: deviceId,
      timestamp_precision: 'day',
    });
    assert.equal(res.statusCode, 400);
  });

  it('moves a hand log and its children to a corrected time', async () => {
    const meal = await insertFoodIntakeEvent(ctx.db, {
      pet_id: petId,
      amount: 40,
      food_type: 'wet',
      timestamp: new Date('2026-11-05T08:00:00.000Z'),
    });
    const child = await insertWeightMeasurementEvent(ctx.db, {
      pet_id: petId,
      parent_event_id: meal.id,
      weight: 4100,
      timestamp: meal.timestamp,
    });

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/events/${meal.id}`,
      payload: {
        timestamp: '2026-11-04T10:00:00.000Z',
        timestamp_precision: 'day',
      },
    });
    assert.equal(res.statusCode, 200);

    const moved = await ctx.db
      .selectFrom('event')
      .select(['timestamp', 'timestamp_precision'])
      .where('id', '=', child.id)
      .executeTakeFirstOrThrow();
    assert.deepEqual(moved, {
      timestamp: new Date('2026-11-04T10:00:00.000Z'),
      timestamp_precision: 'day',
    });
  });

  it("refuses to move a device's reading", async () => {
    const reading = await insertWeightMeasurementEvent(ctx.db, {
      pet_id: petId,
      device_id: deviceId,
      weight: 4150,
    });
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/events/${reading.id}`,
      payload: { timestamp: '2026-11-01T10:00:00.000Z' },
    });
    assert.equal(res.statusCode, 409);
  });
});
