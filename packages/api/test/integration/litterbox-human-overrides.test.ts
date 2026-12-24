import assert from 'node:assert/strict';
import { Console } from 'node:console';
import { Writable } from 'node:stream';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';
import {
  encodeLitterboxRawData,
  LITTERBOX_RAW_DATA_VERSION_2,
  type GetEventDTO,
} from 'shared';

import { EventBus } from '../../src/services/devices/EventBus.ts';
import { LitterboxVisitTracker } from '../../src/services/litterbox/LitterboxVisitTracker.ts';
import { recordIdentification } from '../../src/services/recognition/identification.ts';
import {
  insertDevice,
  insertLitterboxEvent,
  insertPet,
  insertProviderAccount,
  insertWeightMeasurementEvent,
} from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import { gramsPlateauAround } from '../helpers/litterboxAnalyzerFixtures.ts';
import {
  CAT_G,
  frameFor,
  visitWeights,
} from '../helpers/litterboxVisitFrames.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const AWAITING_CONTRACT = {
  todo: 'ingest can overwrite what a person decided: which corrections it must keep is not decided yet',
};

const LIGHT_G = 3500;
const HEAVY_G = 5200;
const VISIT_AT = new Date('2026-07-01T12:00:00.000Z');

/** Logs go nowhere; errors still reach stderr. */
const quiet = new Console({
  stdout: new Writable({ write: (_chunk, _encoding, done) => done() }),
  stderr: process.stderr,
});

/**
 * A trace whose plateau sits on the heavy cat's weight. v2 keeps its sub-gram
 * ripple; whole-gram v1 flattens it and no cat weight is read from it.
 */
function heavyTrace(): Buffer {
  const weights = gramsPlateauAround(HEAVY_G, 800);
  return Buffer.from(
    encodeLitterboxRawData({
      version: LITTERBOX_RAW_DATA_VERSION_2,
      startTimeMs: VISIT_AT.getTime(),
      weights,
      sampleOffsetsMs: weights.map((_, i) => i * 100),
    }),
  );
}

describe('litterbox paths against human decisions', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let deviceId: number;
  let lightId: number;
  let heavyId: number;

  before(async () => {
    ctx = await createTestDb();
    app = await createTestApp(ctx, {
      integrationManager: createTestIntegrationManager(ctx.db),
    });
    const account = await insertProviderAccount(ctx.db, {
      provider: 'esphome',
    });
    deviceId = (
      await insertDevice(ctx.db, {
        provider_account_id: account.id,
        type: 'litterbox',
      })
    ).id;
    lightId = (await insertPet(ctx.db, { name: 'Light Cat' })).id;
    heavyId = (await insertPet(ctx.db, { name: 'Heavy Cat' })).id;
    const weighedAt = new Date('2026-05-01T09:00:00.000Z');
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: lightId,
      timestamp: weighedAt,
      weight: LIGHT_G,
    });
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: heavyId,
      timestamp: weighedAt,
      weight: HEAVY_G,
    });
  });

  beforeEach(async () => {
    await ctx.db
      .deleteFrom('event')
      .where('device_id', '=', deviceId)
      .execute();
  });

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
  });

  const visits = () =>
    ctx.db
      .selectFrom('event')
      .selectAll()
      .where('device_id', '=', deviceId)
      .where('type', '=', 'litterbox_use')
      .orderBy('timestamp')
      .execute();

  const send = async (
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    payload?: object,
  ) => {
    const res = await app.inject({ method, url, payload });
    assert.equal(res.statusCode, 200, res.body);
    return res;
  };

  const reidentify = () =>
    send('POST', `/api/devices/${deviceId}/litterbox-visits/reidentify`);

  describe('re-identification', () => {
    it('keeps a visit a person attributed by hand on that pet', async () => {
      const visit = await insertLitterboxEvent(ctx.db, {
        pet_id: lightId,
        attributed_by: 'manual',
        human_reviewed: true,
        device_id: deviceId,
        timestamp: VISIT_AT,
        raw_data: heavyTrace(),
      });

      await reidentify();

      const [row] = await visits();
      assert.equal(row?.id, visit.id);
      assert.equal(row?.pet_id, lightId);
      assert.equal(row?.attributed_by, 'manual');
    });

    const weighedVisit = async ({ human_reviewed = false } = {}) => {
      const visit = await insertLitterboxEvent(ctx.db, {
        pet_id: heavyId,
        attributed_by: 'weight',
        human_reviewed,
        device_id: deviceId,
        timestamp: VISIT_AT,
        raw_data: heavyTrace(),
      });
      const reading = await insertWeightMeasurementEvent(ctx.db, {
        pet_id: heavyId,
        attributed_by: 'weight',
        device_id: deviceId,
        parent_event_id: visit.id,
        timestamp: VISIT_AT,
        weight: HEAVY_G - 100,
      });
      return { visit, reading };
    };

    const weightsUnder = async (visitId: number) => {
      const rows = await ctx.db
        .selectFrom('event')
        .select('data')
        .where('parent_event_id', '=', visitId)
        .where('type', '=', 'weight_measurement')
        .execute();
      return rows.map(({ data }) =>
        data.type === 'weight_measurement' ? data.weight : null,
      );
    };

    it('takes the weight of a visit nobody touched anew', async () => {
      const { visit } = await weighedVisit();

      await reidentify();

      assert.deepEqual(await weightsUnder(visit.id), [HEAVY_G]);
    });

    it('does not bring back a cat weight a person removed', async () => {
      const { visit, reading } = await weighedVisit();
      await send('DELETE', `/api/events/${reading.id}`);

      await reidentify();

      assert.deepEqual(await weightsUnder(visit.id), []);
    });

    it('adds no weight to a visit a person reviewed without one', async () => {
      const visit = await insertLitterboxEvent(ctx.db, {
        pet_id: heavyId,
        attributed_by: 'weight',
        human_reviewed: true,
        device_id: deviceId,
        timestamp: VISIT_AT,
        raw_data: heavyTrace(),
      });

      await reidentify();

      assert.deepEqual(await weightsUnder(visit.id), []);
    });

    it('keeps the weight of a visit a person reviewed', async () => {
      const { visit } = await weighedVisit({ human_reviewed: true });

      await reidentify();

      assert.deepEqual(await weightsUnder(visit.id), [HEAVY_G - 100]);
    });

    it('keeps a cat weight a person corrected', async () => {
      const visit = await insertLitterboxEvent(ctx.db, {
        pet_id: heavyId,
        attributed_by: 'weight',
        device_id: deviceId,
        timestamp: VISIT_AT,
        raw_data: heavyTrace(),
      });
      const reading = await insertWeightMeasurementEvent(ctx.db, {
        pet_id: heavyId,
        attributed_by: 'weight',
        device_id: deviceId,
        parent_event_id: visit.id,
        timestamp: VISIT_AT,
        weight: HEAVY_G,
      });
      // The weight editor's save, exactly as it sends it.
      await send('PATCH', `/api/events/${reading.id}`, {
        data: { type: 'weight_measurement', weight: 5000 },
        human_reviewed: true,
      });

      await reidentify();

      const child = await ctx.db
        .selectFrom('event')
        .select('data')
        .where('parent_event_id', '=', visit.id)
        .where('type', '=', 'weight_measurement')
        .executeTakeFirst();
      assert.deepEqual(child?.data, {
        type: 'weight_measurement',
        weight: 5000,
      });
    });
  });

  describe('device visit records', () => {
    let tracker: LitterboxVisitTracker;

    beforeEach(() => {
      tracker = new LitterboxVisitTracker(deviceId, {
        db: ctx.db,
        eventBus: new EventBus(),
        logger: quiet,
        readCounters: () => ({}),
      });
    });

    afterEach(() => {
      tracker.dispose();
    });

    it(
      'does not record again a visit a person deleted when its record is delivered again',
      AWAITING_CONTRACT,
      async () => {
        const { bytes, frame } = frameFor(visitWeights());
        assert.equal(await tracker.ingestFrame(frame, bytes), 'recorded_visit');
        const [visit] = await visits();
        assert.ok(visit);
        await send('DELETE', `/api/events/${visit.id}`);

        // The broker hands the retained `visit/last` to every new connection.
        await tracker.ingestFrame(frame, bytes);

        assert.equal((await visits()).length, 0);
      },
    );

    it(
      'keeps a waste weight a person corrected when the continuing record arrives',
      AWAITING_CONTRACT,
      async () => {
        const weights = visitWeights();
        // The cat sat through the device timeout, so the first record closes
        // with no waste and a later one continues it.
        const sitting = frameFor([...weights.slice(0, 150), CAT_G, CAT_G]);
        assert.equal(
          await tracker.ingestFrame(sitting.frame, sitting.bytes),
          'recorded_visit',
        );
        const [visit] = await visits();
        assert.ok(visit);
        const stored = (
          await send('GET', `/api/events/${visit.id}`)
        ).json<GetEventDTO>();
        assert.equal(stored.data.type, 'litterbox_use');
        if (stored.data.type !== 'litterbox_use') return;
        await send('PATCH', `/api/events/${visit.id}`, {
          data: { ...stored.data, elimination_weight: 25 },
          human_reviewed: true,
        });

        const leaving = frameFor([CAT_G, CAT_G, 2000, 400, 31, 31, 31], {
          id: sitting.frame.trailer.id + 130,
          ended: sitting.frame.trailer.id + 145,
          duration: 15,
          continued: true,
          visit: null,
        });
        await tracker.ingestFrame(leaving.frame, leaving.bytes);

        const [after] = await visits();
        assert.equal(
          after?.data.type === 'litterbox_use' && after.data.elimination_weight,
          25,
        );
      },
    );
  });

  it('moves the weight of a visit to the cat a person names', async () => {
    const visit = await insertLitterboxEvent(ctx.db, {
      pet_id: heavyId,
      attributed_by: 'weight',
      device_id: deviceId,
      timestamp: VISIT_AT,
    });
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: heavyId,
      attributed_by: 'weight',
      device_id: deviceId,
      parent_event_id: visit.id,
      timestamp: VISIT_AT,
      weight: 4300,
    });

    await send('PATCH', `/api/events/${visit.id}`, { pet_id: lightId });

    const weight = await ctx.db
      .selectFrom('event')
      .select('pet_id')
      .where('parent_event_id', '=', visit.id)
      .executeTakeFirst();
    assert.equal(weight?.pet_id, lightId);
  });

  describe('recognition', () => {
    it(
      'leaves a visit a person marked unresolved alone',
      AWAITING_CONTRACT,
      async () => {
        const visit = await insertLitterboxEvent(ctx.db, {
          pet_id: lightId,
          attributed_by: 'weight',
          device_id: deviceId,
          timestamp: VISIT_AT,
        });
        // The owner answers while the inference call is still in flight.
        await send('PATCH', `/api/events/${visit.id}`, {
          pet_id: null,
          caused_by: 'unknown',
          human_reviewed: true,
        });

        await recordIdentification(
          ctx.db,
          visit.id,
          {
            pet_id: heavyId,
            caused_by: 'pet',
            pet_name: 'Heavy Cat',
            raw_response: 'Heavy Cat',
          },
          'mock-model',
        );

        const [row] = await visits();
        assert.equal(row?.pet_id, null);
        assert.equal(row?.caused_by, 'unknown');
      },
    );
  });
});
