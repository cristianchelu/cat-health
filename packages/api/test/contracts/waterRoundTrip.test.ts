import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import {
  encodeWaterRawData,
  WATER_RAW_DATA_VERSION_1,
  type GetEventWithChildrenDTO,
} from 'shared';

import { decodeWaterRawData } from '../../../ui/src/components/events/decodeWaterRawData.ts';
import { insertPet, insertWaterIntakeEvent } from '../helpers/fixtures.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

describe('water raw_data wire round-trip', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;

  before(async () => {
    ctx = await createTestDb();
    app = await createTestApp(ctx);
  });

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
  });

  it('shared encode → stored → GET /api/events/:id → UI decode preserves visit data', async () => {
    const startTimeMs = Date.UTC(2026, 4, 10, 9, 15, 0);
    const encoded = encodeWaterRawData({
      version: WATER_RAW_DATA_VERSION_1,
      startTimeMs,
      context: { waterLevel: 55 },
      weights: [1000, 998.5, 996.25],
    });
    const pet = await insertPet(ctx.db);
    const event = await insertWaterIntakeEvent(ctx.db, {
      pet_id: pet.id,
      amount: 3.75,
      raw_data: Buffer.from(encoded),
    });

    const res = await app.inject({
      method: 'GET',
      url: `/api/events/${event.id}`,
    });
    assert.equal(res.statusCode, 200);
    const decoded = decodeWaterRawData(
      res.json<GetEventWithChildrenDTO>().raw_data,
    );

    assert.ok(decoded);
    assert.equal(decoded.startTime?.getTime(), startTimeMs);
    assert.equal(decoded.context.waterLevel, 55);
    assert.deepEqual(decoded.weights, [1000, 998.5, 996.25]);
  });

  it('UI decode returns null for malformed wire payloads', () => {
    assert.equal(decodeWaterRawData(null), null);
    assert.equal(decodeWaterRawData([99]), null);
  });
});
