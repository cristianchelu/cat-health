import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import {
  encodeLitterboxRawData,
  LITTERBOX_RAW_DATA_VERSION_1,
  LITTERBOX_RAW_DATA_VERSION_2,
  type GetEventDTO,
  type GetEventWithChildrenDTO,
  type ReidentifyLitterboxVisitsResponseDTO,
} from 'shared';
import type { FastifyInstance } from 'fastify';

import { createDeviceFriendlyAccountManager } from '../helpers/accountManagerDoubles.ts';
import {
  insertDevice,
  insertLitterboxEvent,
  insertPet,
  insertProviderAccount,
  insertWeightMeasurementEvent,
} from '../helpers/fixtures.ts';
import { gramsPlateauAround } from '../helpers/litterboxAnalyzerFixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

async function clearDeviceLitterboxVisits(
  ctx: TestDbContext,
  deviceId: number,
): Promise<void> {
  const visits = await ctx.db
    .selectFrom('event')
    .select('id')
    .where('device_id', '=', deviceId)
    .where('type', '=', 'litterbox_use')
    .execute();

  const visitIds = visits.map((visit) => visit.id);
  if (visitIds.length === 0) {
    return;
  }

  await ctx.db
    .deleteFrom('event_record')
    .where('parent_event_id', 'in', visitIds)
    .execute();
  await ctx.db.deleteFrom('event_record').where('id', 'in', visitIds).execute();
}

describe('devices API litterbox reidentify', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let deviceId: number;
  let lightPetId: number;
  let heavyPetId: number;

  before(async () => {
    ctx = await createTestDb();
    const account = await insertProviderAccount(ctx.db, {
      provider: 'inference',
      name: 'Reidentify account',
    });
    const manager = createDeviceFriendlyAccountManager(account.id);
    app = await createTestApp(ctx, {
      integrationManager: createTestIntegrationManager(ctx.db, {
        accountManagers: new Map([[account.id, manager]]),
      }),
    });

    const device = await insertDevice(ctx.db, {
      provider_account_id: account.id,
      name: 'Reidentify litterbox',
      type: 'litterbox',
      external_id: 'lb-reidentify-1',
    });
    deviceId = device.id;

    const light = await insertPet(ctx.db, { name: 'Light Cat' });
    const heavy = await insertPet(ctx.db, { name: 'Heavy Cat' });
    lightPetId = light.id;
    heavyPetId = heavy.id;

    const beforeVisit = new Date('2026-05-01T09:00:00.000Z');
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: lightPetId,
      timestamp: beforeVisit,
      weight: 3500,
    });
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: heavyPetId,
      timestamp: beforeVisit,
      weight: 5200,
    });
  });

  beforeEach(async () => {
    await clearDeviceLitterboxVisits(ctx, deviceId);
  });

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
  });

  /**
   * A 10 Hz visit blob whose plateau weighs `catGrams`. v2 keeps the
   * plateau's sub-gram ripple, which whole-gram v1 would flatten.
   */
  const visitBlob = (at: Date, catGrams: number) => {
    const weights = gramsPlateauAround(catGrams, 800);
    return Buffer.from(
      encodeLitterboxRawData({
        version: LITTERBOX_RAW_DATA_VERSION_2,
        startTimeMs: at.getTime(),
        weights,
        sampleOffsetsMs: weights.map((_, i) => i * 100),
      }),
    );
  };

  const reidentify = async (query = '') => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/devices/${deviceId}/litterbox-visits/reidentify${query}`,
    });
    assert.equal(res.statusCode, 200);
    return res.json<ReidentifyLitterboxVisitsResponseDTO>();
  };

  const readVisit = async (id: number) => {
    const res = await app.inject({ method: 'GET', url: `/api/events/${id}` });
    assert.equal(res.statusCode, 200);
    return res.json<GetEventWithChildrenDTO>();
  };

  const litterboxData = (event: GetEventDTO) => {
    if (event.data.type !== 'litterbox_use') {
      assert.fail(`expected a litterbox_use event, got ${event.data.type}`);
    }
    return event.data;
  };

  const weightReading = (event: GetEventWithChildrenDTO) => {
    const child = event.children.find(
      (c) => c.data.type === 'weight_measurement',
    );
    if (child?.data.type !== 'weight_measurement') {
      assert.fail('expected a weight_measurement child on the visit');
    }
    return { pet_id: child.pet_id, weight: child.data.weight };
  };

  /** A visit filed under the light cat whose trace weighs like the heavy one. */
  const insertMislabeledVisit = async (
    at: Date,
    seed: { human_reviewed?: boolean; attributed_by?: 'manual' } = {},
  ) => {
    const visit = await insertLitterboxEvent(ctx.db, {
      pet_id: lightPetId,
      device_id: deviceId,
      timestamp: at,
      ...(seed.human_reviewed
        ? { elimination_type: 'urination', elimination_weight: 18 }
        : { elimination_type: 'unknown' }),
      attributed_by: seed.attributed_by,
      human_reviewed: seed.human_reviewed ?? false,
      raw_data: visitBlob(at, 5200),
    });
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: lightPetId,
      device_id: deviceId,
      parent_event_id: visit.id,
      timestamp: at,
      weight: 3500,
    });
    return visit;
  };

  it('reassigns a misidentified visit to the cat its weight matches', async () => {
    const at = new Date('2026-05-01T12:00:00.000Z');
    const visit = await insertLitterboxEvent(ctx.db, {
      pet_id: lightPetId,
      device_id: deviceId,
      timestamp: at,
      elimination_type: 'unknown',
      raw_data: Buffer.from(
        encodeLitterboxRawData({
          version: LITTERBOX_RAW_DATA_VERSION_1,
          startTimeMs: at.getTime(),
          weights: gramsPlateauAround(5200, 800),
        }),
      ),
    });

    await reidentify();

    const after = await readVisit(visit.id);
    assert.equal(after.pet_id, heavyPetId);
    assert.notEqual(litterboxData(after).elimination_type, 'unknown');
  });

  it('moves the visit’s weight reading to the reidentified cat', async () => {
    const visit = await insertMislabeledVisit(
      new Date('2026-05-01T12:00:00.000Z'),
    );

    await reidentify();

    const reading = weightReading(await readVisit(visit.id));
    assert.equal(reading.pet_id, heavyPetId);
    assert.equal(reading.weight, 5200);
  });

  it('leaves a human-reviewed visit as it is', async () => {
    const visit = await insertMislabeledVisit(
      new Date('2026-05-01T14:00:00.000Z'),
      { human_reviewed: true },
    );

    await reidentify();

    const after = await readVisit(visit.id);
    assert.equal(after.pet_id, lightPetId);
    assert.equal(litterboxData(after).elimination_type, 'urination');
    assert.equal(litterboxData(after).elimination_weight, 18);
    assert.equal(weightReading(after).pet_id, lightPetId);
  });

  it('keeps the cat a person confirmed and still re-analyzes the rest', async () => {
    const visit = await insertMislabeledVisit(
      new Date('2026-05-01T14:00:00.000Z'),
      { attributed_by: 'manual' },
    );

    const { updated_pet, updated_analysis } = await reidentify();

    const after = await readVisit(visit.id);
    assert.equal(after.pet_id, lightPetId);
    assert.deepEqual([updated_pet, updated_analysis], [0, 1]);
  });

  it('skips a visit without raw data', async () => {
    const visit = await insertLitterboxEvent(ctx.db, {
      pet_id: lightPetId,
      device_id: deviceId,
      timestamp: new Date('2026-05-01T16:00:00.000Z'),
      elimination_type: 'unknown',
    });

    const body = await reidentify();

    assert.equal(body.skipped, 1);
    const after = await readVisit(visit.id);
    assert.equal(after.pet_id, lightPetId);
    assert.equal(litterboxData(after).elimination_type, 'unknown');
  });

  it('reports what it processed, updated and skipped', async () => {
    await insertMislabeledVisit(new Date('2026-05-01T12:00:00.000Z'));
    await insertMislabeledVisit(new Date('2026-05-01T14:00:00.000Z'), {
      human_reviewed: true,
    });
    await insertLitterboxEvent(ctx.db, {
      pet_id: lightPetId,
      device_id: deviceId,
      timestamp: new Date('2026-05-01T16:00:00.000Z'),
      elimination_type: 'unknown',
    });

    // The reviewed visit keeps its cat and type, and gets the segments it lacked.
    assert.deepEqual(await reidentify(), {
      processed: 3,
      updated_pet: 1,
      updated_analysis: 2,
      updated_weight: 1,
      skipped: 1,
    });
  });

  it('persists the offsets-derived sample rate on v2 visits', async () => {
    const visitAt = new Date('2026-08-01T12:00:00.000Z');
    const weights = gramsPlateauAround(5200, 800);
    const raw = Buffer.from(
      encodeLitterboxRawData({
        version: LITTERBOX_RAW_DATA_VERSION_2,
        startTimeMs: visitAt.getTime(),
        weights,
        sampleOffsetsMs: weights.map((_, i) => i * 137),
      }),
    );

    const visit = await insertLitterboxEvent(ctx.db, {
      pet_id: heavyPetId,
      device_id: deviceId,
      timestamp: visitAt,
      elimination_type: 'unknown',
      raw_data: raw,
    });

    await reidentify();

    // 137 ms between samples is 7.299 Hz.
    assert.equal(
      litterboxData(await readVisit(visit.id)).sample_rate_hz,
      7.299,
    );
  });

  it('leaves visits with a non-pet cause alone', async () => {
    const at = new Date('2026-07-01T12:00:00.000Z');
    const visit = await insertLitterboxEvent(ctx.db, {
      pet_id: null,
      caused_by: 'robot_vacuum',
      attributed_by: 'manual',
      device_id: deviceId,
      timestamp: at,
      elimination_type: 'unknown',
      raw_data: visitBlob(at, 5200),
    });

    await reidentify();

    const after = await readVisit(visit.id);
    assert.deepEqual(
      [after.pet_id, after.caused_by, after.children],
      [null, 'robot_vacuum', []],
    );
  });

  it('respects the after query window', async () => {
    const early = await insertMislabeledVisit(
      new Date('2026-06-01T10:00:00.000Z'),
    );
    const late = await insertMislabeledVisit(
      new Date('2026-06-02T10:00:00.000Z'),
    );

    const report = await reidentify(
      `?after=${encodeURIComponent('2026-06-01T23:59:59.000Z')}`,
    );

    assert.equal(report.processed, 1);
    assert.equal((await readVisit(early.id)).pet_id, lightPetId);
    assert.equal((await readVisit(late.id)).pet_id, heavyPetId);
  });
});
