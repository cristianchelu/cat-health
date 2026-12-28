import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { sql } from 'kysely';

import {
  down,
  up,
} from '../../src/database/migrations/202612101200_event_external_id.ts';
import { insertDevice, insertProviderAccount } from '../helpers/fixtures.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
  withEventTable,
} from '../helpers/testDb.ts';

const LEGACY_MEAL = {
  type: 'food_intake',
  food_type: 'dry',
  amount: 5,
  provider_data: {
    provider: 'surepet',
    external_key: '94e3a5f4235c79539cd0081b',
    tag_id: 80002,
    weight_context: 5,
  },
};

describe('lifting device event identity out of data', () => {
  let ctx: TestDbContext;
  let deviceId: number;
  let mealId: number;

  // `createTestDb` has already run the migration, so `down` puts the table
  // back in the shape a pre-migration database has before the legacy row goes in.
  before(async () => {
    ctx = await createTestDb();
    const account = await insertProviderAccount(ctx.db, {
      provider: 'surepet',
    });
    deviceId = (
      await insertDevice(ctx.db, {
        provider_account_id: account.id,
        type: 'feeder',
      })
    ).id;
    await withEventTable(ctx.db, async () => {
      await down(ctx.db);
      const inserted = await sql<{ id: number }>`
      INSERT INTO event (
        device_id, caused_by, timestamp, recorded_at, data, human_reviewed
      )
      VALUES (
        ${deviceId}, 'unknown', '2026-09-20T08:00:00.000Z',
        '2026-09-20T08:00:00.000Z', ${JSON.stringify(LEGACY_MEAL)}, 'true'
      )
      RETURNING id
    `.execute(ctx.db);
      mealId = inserted.rows[0]?.id ?? 0;
      await up(ctx.db);
    });
  });

  after(async () => {
    await destroyTestDb(ctx);
  });

  const stored = () =>
    ctx.db
      .selectFrom('event')
      .select(['data', 'external_id', 'provider_data'])
      .where('id', '=', mealId)
      .executeTakeFirstOrThrow();

  it('moves the key into external_id', async () => {
    assert.equal((await stored()).external_id, '94e3a5f4235c79539cd0081b');
  });

  it('moves the rest of the description into provider_data', async () => {
    assert.deepEqual((await stored()).provider_data, {
      provider: 'surepet',
      tag_id: 80002,
      weight_context: 5,
    });
  });

  it('leaves data describing only the meal', async () => {
    assert.deepEqual((await stored()).data, {
      type: 'food_intake',
      food_type: 'dry',
      amount: 5,
    });
  });
});
