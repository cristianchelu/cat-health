import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  encodeLitterboxRawData,
  LITTERBOX_RAW_DATA_VERSION_1,
  LITTERBOX_RAW_DATA_VERSION_2,
  type GetEventDTO,
} from 'shared';
import type { FastifyInstance } from 'fastify';

import {
  insertLitterboxEvent,
  insertPet,
  insertWaterIntakeEvent,
  insertWeightMeasurementEvent,
} from '../helpers/fixtures.ts';
import { gramsPlateauAround } from '../helpers/litterboxAnalyzerFixtures.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

describe('events API analyze', () => {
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

  it('recomputes litterbox segments from raw_data', async () => {
    const visitTime = new Date(Date.UTC(2026, 2, 1, 10, 0, 0));
    const pet = await insertPet(ctx.db, { name: 'Analyzer Cat' });
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: pet.id,
      timestamp: new Date(visitTime.getTime() - 60_000),
      weight: 4200,
    });

    const weights = gramsPlateauAround(4200, 800);
    const rawData = Buffer.from(
      encodeLitterboxRawData({
        version: LITTERBOX_RAW_DATA_VERSION_1,
        startTimeMs: visitTime.getTime(),
        weights,
      }),
    );

    const event = await insertLitterboxEvent(ctx.db, {
      pet_id: pet.id,
      timestamp: visitTime,
      elimination_type: 'unknown',
      raw_data: rawData,
    });

    const analyze = await app.inject({
      method: 'POST',
      url: `/api/events/${event.id}/analyze`,
    });

    assert.equal(analyze.statusCode, 200);
    const updated = analyze.json();
    assert.ok(Array.isArray(updated.data.segments));
    assert.ok(updated.data.segments.length > 0);
    assert.notEqual(updated.data.elimination_type, 'unknown');
    // v1 blob carries no offsets: rate falls back to (samples-1)/duration.
    assert.equal(
      updated.data.sample_rate_hz,
      Math.round(((weights.length - 1) / 60) * 1000) / 1000,
    );
  });

  it('persists the offsets-derived sample rate for v2 raw_data', async () => {
    const visitTime = new Date(Date.UTC(2026, 7, 19, 10, 0, 0));
    const pet = await insertPet(ctx.db, { name: 'True Rate Cat' });
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: pet.id,
      timestamp: new Date(visitTime.getTime() - 60_000),
      weight: 4200,
    });

    const weights = gramsPlateauAround(4200, 800);
    // ~7.3Hz: 137ms between samples.
    const sampleOffsetsMs = weights.map((_, i) => i * 137);
    const rawData = Buffer.from(
      encodeLitterboxRawData({
        version: LITTERBOX_RAW_DATA_VERSION_2,
        startTimeMs: visitTime.getTime(),
        weights,
        sampleOffsetsMs,
      }),
    );

    const event = await insertLitterboxEvent(ctx.db, {
      pet_id: pet.id,
      timestamp: visitTime,
      elimination_type: 'unknown',
      raw_data: rawData,
    });

    const analyze = await app.inject({
      method: 'POST',
      url: `/api/events/${event.id}/analyze`,
    });

    assert.equal(analyze.statusCode, 200);
    const updated = analyze.json();
    assert.ok(Array.isArray(updated.data.segments));
    // 1000/137 ≈ 7.299Hz, from the offsets — not the 60s fixture duration.
    assert.equal(updated.data.sample_rate_hz, 7.299);
  });

  it('draws the trace of a reviewed visit and stores nothing of it', async () => {
    const visitTime = new Date(Date.UTC(2026, 7, 20, 10, 0, 0));
    const pet = await insertPet(ctx.db, { name: 'Reviewed Cat' });
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: pet.id,
      timestamp: new Date(visitTime.getTime() - 60_000),
      weight: 4200,
    });
    const event = await insertLitterboxEvent(ctx.db, {
      pet_id: pet.id,
      timestamp: visitTime,
      elimination_type: 'unknown',
      human_reviewed: true,
      raw_data: Buffer.from(
        encodeLitterboxRawData({
          version: LITTERBOX_RAW_DATA_VERSION_1,
          startTimeMs: visitTime.getTime(),
          weights: gramsPlateauAround(4200, 800),
        }),
      ),
    });

    const analyze = await app.inject({
      method: 'POST',
      url: `/api/events/${event.id}/analyze`,
    });

    const { data } = analyze.json<GetEventDTO>();
    assert.ok(data.type === 'litterbox_use' && data.segments?.length);
    assert.equal(data.elimination_type, 'unknown');
    const stored = await app.inject({
      method: 'GET',
      url: `/api/events/${event.id}`,
    });
    assert.deepEqual(stored.json<GetEventDTO>().data, event.data);
  });

  it('rejects analyze when raw_data is missing', async () => {
    const pet = await insertPet(ctx.db, { name: 'No Raw Cat' });
    const event = await insertLitterboxEvent(ctx.db, { pet_id: pet.id });

    const analyze = await app.inject({
      method: 'POST',
      url: `/api/events/${event.id}/analyze`,
    });

    assert.equal(analyze.statusCode, 400);
    assert.match(analyze.json().message, /raw_data/i);
  });

  it('rejects analyze for non-litterbox events', async () => {
    const pet = await insertPet(ctx.db, { name: 'Water Cat' });
    const event = await insertWaterIntakeEvent(ctx.db, {
      pet_id: pet.id,
      amount: 5,
    });

    const analyze = await app.inject({
      method: 'POST',
      url: `/api/events/${event.id}/analyze`,
    });

    assert.equal(analyze.statusCode, 400);
    assert.match(analyze.json().message, /litterbox_use/i);
  });
});
