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
import { CAT_G, visitWeights } from '../helpers/litterboxVisitFrames.ts';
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

  describe('on a visit a person had a word on', () => {
    const visitTime = new Date(Date.UTC(2026, 7, 20, 10, 0, 0));
    const weights = visitWeights();
    let petId: number;

    before(async () => {
      petId = (await insertPet(ctx.db, { name: 'Reviewed Cat' })).id;
      await insertWeightMeasurementEvent(ctx.db, {
        pet_id: petId,
        timestamp: new Date(visitTime.getTime() - 60_000),
        weight: CAT_G,
      });
    });

    const reviewedVisit = (
      seed: Partial<Parameters<typeof insertLitterboxEvent>[1]>,
    ) =>
      insertLitterboxEvent(ctx.db, {
        pet_id: petId,
        timestamp: visitTime,
        human_reviewed: true,
        duration: weights.length / 10,
        raw_data: Buffer.from(
          encodeLitterboxRawData({
            version: LITTERBOX_RAW_DATA_VERSION_1,
            startTimeMs: visitTime.getTime(),
            weights,
          }),
        ),
        ...seed,
      });
    const visitFrom = async (method: 'GET' | 'POST', url: string) => {
      const res = await app.inject({ method, url: `/api/events/${url}` });
      assert.equal(res.statusCode, 200, res.body);
      const { data } = res.json<GetEventDTO>();
      assert.ok(data.type === 'litterbox_use');
      return data;
    };

    it('draws the new segments and keeps the ones it has', async () => {
      const segments = [{ state: 'occupied', start: 0, end: 3 }];
      const event = await reviewedVisit({ segments });

      const drawn = await visitFrom('POST', `${event.id}/analyze`);

      assert.notDeepEqual(drawn.segments, segments);
      assert.deepEqual(await visitFrom('GET', `${event.id}`), event.data);
    });

    it('stores segments where it had none, by the type it was given', async () => {
      const analyzed = await visitFrom(
        'POST',
        `${(await reviewedVisit({ elimination_type: 'unknown' })).id}/analyze`,
      );
      assert.equal(analyzed.elimination_type, 'unknown');

      for (const type of ['urination', 'defecation'] as const) {
        const event = await reviewedVisit({ elimination_type: type });

        await visitFrom('POST', `${event.id}/analyze`);

        const stored = await visitFrom('GET', `${event.id}`);
        assert.equal(stored.elimination_type, type);
        const bouts = stored.segments?.filter(
          ({ state }) => state === 'eliminating',
        );
        assert.ok(bouts?.length);
        assert.ok(bouts.every((bout) => bout.elimination_type === type));
      }
    });

    it('stores new segments by the type they corrected, short of a review', async () => {
      const segments = [{ state: 'occupied', start: 0, end: 3 }];
      const event = await reviewedVisit({ segments, human_reviewed: false });
      const patch = await app.inject({
        method: 'PATCH',
        url: `/api/events/${event.id}`,
        payload: {
          data: { type: 'litterbox_use', elimination_type: 'defecation' },
        },
      });
      assert.equal(patch.statusCode, 200, patch.body);

      const { elimination_type, segments: stored } = await visitFrom(
        'POST',
        `${event.id}/analyze`,
      );

      assert.equal(elimination_type, 'defecation');
      const bouts = stored?.filter(({ state }) => state === 'eliminating');
      assert.ok(bouts?.length);
      assert.ok(bouts.every((bout) => bout.elimination_type === 'defecation'));
    });

    it('stores segments again after an old correction took them', async () => {
      const event = await reviewedVisit({ elimination_type: 'defecation' });
      const patch = await app.inject({
        method: 'PATCH',
        url: `/api/events/${event.id}`,
        payload: { data: { type: 'litterbox_use', segments: null } },
      });
      assert.equal(patch.statusCode, 200, patch.body);

      await visitFrom('POST', `${event.id}/analyze`);

      assert.ok((await visitFrom('GET', `${event.id}`)).segments?.length);
    });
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
