import assert from 'node:assert/strict';
import { Console } from 'node:console';
import { Writable } from 'node:stream';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';

import SQLite from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { encodeLitterboxRawData, LITTERBOX_RAW_DATA_VERSION_2 } from 'shared';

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
  VISIT_ID,
  visitWeights,
} from '../helpers/litterboxVisitFrames.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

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
      .deleteFrom('event_record')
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
      await insertWeightMeasurementEvent(ctx.db, {
        pet_id: heavyId,
        attributed_by: 'weight',
        device_id: deviceId,
        parent_event_id: visit.id,
        timestamp: VISIT_AT,
        weight: HEAVY_G - 100,
      });
      return { visit };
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
      const { visit } = await weighedVisit();
      await send('PATCH', `/api/events/${visit.id}`, { cat_weight_g: null });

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
      await insertWeightMeasurementEvent(ctx.db, {
        pet_id: heavyId,
        attributed_by: 'weight',
        device_id: deviceId,
        parent_event_id: visit.id,
        timestamp: VISIT_AT,
        weight: HEAVY_G,
      });
      await send('PATCH', `/api/events/${visit.id}`, { cat_weight_g: 5000 });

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

    it('does not record again a visit a person deleted when its record is delivered again', async () => {
      const { bytes, frame } = frameFor(visitWeights());
      assert.equal(await tracker.ingestFrame(frame, bytes), 'recorded_visit');
      const [visit] = await visits();
      assert.ok(visit);
      await send('DELETE', `/api/events/${visit.id}`);

      // The broker hands the retained `visit/last` to every new connection.
      await tracker.ingestFrame(frame, bytes);

      assert.equal((await visits()).length, 0);
    });

    describe('of a cat that sat through the device timeout', () => {
      const weights = visitWeights();
      const sitting = frameFor([...weights.slice(0, 150), CAT_G, CAT_G]);
      const leaving = frameFor([CAT_G, CAT_G, 2000, 400, 31, 31, 31], {
        id: sitting.frame.trailer.id + 130,
        ended: sitting.frame.trailer.id + 145,
        duration: 15,
        continued: true,
        visit: null,
      });

      const sit = async () => {
        await tracker.ingestFrame(sitting.frame, sitting.bytes);
        const [visit] = await visits();
        assert.ok(visit);
        return visit;
      };
      const leave = () => tracker.ingestFrame(leaving.frame, leaving.bytes);

      const visitData = async () => {
        const [visit] = await visits();
        assert.ok(visit?.data.type === 'litterbox_use');
        return visit.data;
      };

      it('keeps a waste weight a person corrected', async () => {
        const { id } = await sit();
        await send('PATCH', `/api/events/${id}`, {
          data: { type: 'litterbox_use', elimination_weight: 25 },
          human_reviewed: true,
        });

        await leave();

        assert.equal((await visitData()).elimination_weight, 25);
      });

      it('takes the waste after a person reviewed the visit without it', async () => {
        const { id } = await sit();
        await send('PATCH', `/api/events/${id}`, {
          data: { type: 'litterbox_use', elimination_type: 'defecation' },
          human_reviewed: true,
        });

        await leave();

        const { elimination_type, elimination_weight, straining } =
          await visitData();
        assert.deepEqual(
          { elimination_type, elimination_weight, straining },
          {
            elimination_type: 'defecation',
            elimination_weight: 31,
            straining: false,
          },
        );
      });

      it('keeps waste that arrived while a person had the visit open', async () => {
        const opened = await sit();
        await leave();

        // The whole visit as it was opened, before its waste was known.
        await send('PATCH', `/api/events/${opened.id}`, {
          data: { ...opened.data, elimination_type: 'defecation' },
          human_reviewed: true,
        });

        assert.equal((await visitData()).elimination_weight, 31);
      });
    });

    describe('attached to a visit already scored from its samples', () => {
      const scored = () =>
        insertLitterboxEvent(ctx.db, {
          pet_id: lightId,
          attributed_by: 'weight',
          device_id: deviceId,
          timestamp: new Date(VISIT_ID * 1000),
          elimination_type: 'urination',
        });

      it('is kept beside what a person saved', async () => {
        const { id } = await scored();
        await send('PATCH', `/api/events/${id}`, {
          data: { type: 'litterbox_use', elimination_type: 'defecation' },
          human_reviewed: true,
        });

        const { bytes, frame } = frameFor(visitWeights());
        assert.equal(
          await tracker.ingestFrame(frame, bytes),
          'attached_to_existing',
        );

        const [visit] = await visits();
        assert.ok(visit?.data.type === 'litterbox_use');
        assert.equal(visit.data.elimination_type, 'defecation');
        assert.equal(visit.data.device_verdict?.visit_id, VISIT_ID);
        assert.equal(visit.raw_data?.[0], 3);
      });

      it('does not undo a save that lands while the record is read', async () => {
        await scored();
        // The counters are read after the visit was looked up and before the
        // record is written, so a save made here lands between the two.
        const other = new SQLite(ctx.dbPath);
        const racing = new LitterboxVisitTracker(deviceId, {
          db: ctx.db,
          eventBus: new EventBus(),
          logger: quiet,
          readCounters: () => {
            other
              .prepare(
                `update event_record
                 set data = json_set(data, '$.elimination_type', 'defecation')
                 where device_id = ?`,
              )
              .run(deviceId);
            return {};
          },
        });

        const { bytes, frame } = frameFor(visitWeights());
        await racing.ingestFrame(frame, bytes);
        racing.dispose();
        other.close();

        const [visit] = await visits();
        assert.ok(visit?.data.type === 'litterbox_use');
        assert.equal(visit.data.elimination_type, 'defecation');
        assert.equal(visit.data.device_verdict?.visit_id, VISIT_ID);
      });
    });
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
    it('leaves a visit a person marked unresolved alone', async () => {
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
    });
  });
});
