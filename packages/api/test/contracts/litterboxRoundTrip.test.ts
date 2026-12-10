import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import {
  encodeLitterboxRawData,
  LITTERBOX_RAW_DATA_VERSION_1,
  LITTERBOX_RAW_DATA_VERSION_2,
  type GetEventWithChildrenDTO,
} from 'shared';

import { decodeLitterboxRawData } from '../../../ui/src/components/events/decodeLitterboxRawData.ts';
import { insertLitterboxEvent, insertPet } from '../helpers/fixtures.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

describe('litterbox raw_data wire round-trip', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let petId: number;

  before(async () => {
    ctx = await createTestDb();
    app = await createTestApp(ctx);
    petId = (await insertPet(ctx.db)).id;
  });

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
  });

  /** Stores the blob as the API does, then reads it back as the UI does. */
  const overTheWire = async (rawData: Uint8Array) => {
    const event = await insertLitterboxEvent(ctx.db, {
      pet_id: petId,
      raw_data: Buffer.from(rawData),
    });
    const res = await app.inject({
      method: 'GET',
      url: `/api/events/${event.id}`,
    });
    assert.equal(res.statusCode, 200);
    return decodeLitterboxRawData(res.json<GetEventWithChildrenDTO>().raw_data);
  };

  it('v1: shared encode → stored → GET /api/events/:id → UI decode preserves visit data', async () => {
    const startTimeMs = Date.UTC(2026, 2, 15, 8, 30, 0);
    const decoded = await overTheWire(
      encodeLitterboxRawData({
        version: LITTERBOX_RAW_DATA_VERSION_1,
        startTimeMs,
        context: {
          wasteWeight: 90,
          litterRemaining: 500,
          deepCleanTimer: 1,
          totalVisits: 4,
          daysSinceLitterReplaced: 2,
          hoursSinceLastScoop: 6,
        },
        weights: [5000, 4975, 4940, 4905],
      }),
    );

    assert.ok(decoded);
    assert.equal(decoded.startTime?.getTime(), startTimeMs);
    assert.deepEqual(decoded.weights, [5000, 4975, 4940, 4905]);
    assert.equal(decoded.context.wasteWeight, 90);
    assert.equal(decoded.context.litterRemaining, 500);
    assert.equal(decoded.context.totalVisits, 4);
  });

  it('v2: shared encode → stored → GET /api/events/:id → UI decode preserves 0.01g weights and offsets', async () => {
    const startTimeMs = Date.UTC(2026, 7, 19, 9, 15, 0);
    const decoded = await overTheWire(
      encodeLitterboxRawData({
        version: LITTERBOX_RAW_DATA_VERSION_2,
        startTimeMs,
        context: {
          wasteWeight: 90.75,
          litterRemaining: 512.5,
          daysSinceDeepClean: 2,
          visitsSinceScoop: 4,
          urinationsSinceScoop: 2,
          defecationsSinceScoop: 2,
        },
        weights: [5000.25, 4975.5, 4940.07, 4905.99],
        sampleOffsetsMs: [0, 137, 274, 90_411],
      }),
    );

    assert.ok(decoded);
    assert.equal(decoded.version, 2);
    assert.equal(decoded.startTime?.getTime(), startTimeMs);
    assert.deepEqual(decoded.weights, [5000.25, 4975.5, 4940.07, 4905.99]);
    assert.deepEqual(decoded.sampleOffsetsMs, [0, 137, 274, 90_411]);
    assert.equal(decoded.context.wasteWeight, 90.75);
    assert.equal(decoded.context.litterRemaining, 512.5);
    assert.equal(decoded.context.daysSinceDeepClean, 2);
    assert.equal(decoded.context.visitsSinceScoop, 4);
    assert.equal(decoded.context.urinationsSinceScoop, 2);
    assert.equal(decoded.context.defecationsSinceScoop, 2);
  });

  it('UI decode returns null for malformed wire payloads', () => {
    assert.equal(decodeLitterboxRawData(null), null);
    assert.equal(decodeLitterboxRawData([99]), null);
  });
});
