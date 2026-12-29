import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import { decodeLitterboxRawData } from 'shared';

import { EventBus } from '../../src/services/devices/EventBus.ts';
import { LitterboxVisitTracker } from '../../src/services/litterbox/LitterboxVisitTracker.ts';
import { recordIdentification } from '../../src/services/recognition/identification.ts';
import {
  insertDevice,
  insertPet,
  insertProviderAccount,
  insertWeightMeasurementEvent,
} from '../helpers/fixtures.ts';
import {
  CAT_G,
  frameFor,
  trailerFor,
  VISIT_ID,
  visitWeights,
} from '../helpers/litterboxVisitFrames.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const FRAME_WAIT_MS = 60;

const quiet = {
  ...console,
  log: () => {},
  warn: () => {},
} as Console;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('LitterboxVisitTracker', () => {
  let ctx: TestDbContext;
  let deviceId: number;
  let petId: number;
  let tracker: LitterboxVisitTracker;
  const eventBus = new EventBus();
  const weights = visitWeights();

  const deviceEvents = () =>
    ctx.db
      .selectFrom('event')
      .selectAll()
      .where('device_id', '=', deviceId)
      .where('parent_event_id', 'is', null)
      .orderBy('timestamp', 'asc')
      .execute();

  /** A native session that mirrors the frame's visit at ~7 Hz. */
  const runNativeSession = (startMs: number) => {
    tracker.activityChanged(true, new Date(startMs));
    weights.forEach((w, i) => {
      if (i % 3 === 2) return;
      tracker.sample(w, new Date(startMs + i * 100));
    });
    tracker.activityChanged(
      false,
      new Date(startMs + weights.length * 100 + 4000),
    );
  };

  before(async () => {
    ctx = await createTestDb();
    const account = await insertProviderAccount(ctx.db, {
      provider: 'esphome',
    });
    deviceId = (await insertDevice(ctx.db, { provider_account_id: account.id }))
      .id;
    petId = (await insertPet(ctx.db)).id;
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: petId,
      weight: CAT_G,
      timestamp: new Date((VISIT_ID - 86_400) * 1000),
    });
  });

  beforeEach(async () => {
    tracker?.dispose();
    await ctx.db
      .deleteFrom('event_record')
      .where('device_id', '=', deviceId)
      .execute();
    tracker = new LitterboxVisitTracker(
      deviceId,
      {
        db: ctx.db,
        eventBus,
        logger: quiet,
        readCounters: () => ({ wasteWeightG: 55, visitsSinceScoop: 2 }),
      },
      { frameWaitMs: FRAME_WAIT_MS },
    );
  });

  after(async () => {
    tracker.dispose();
    await destroyTestDb(ctx);
  });

  it('scores the native session when no device record arrives in time', async () => {
    runNativeSession(VISIT_ID * 1000 + 500);
    assert.equal((await deviceEvents()).length, 0);
    await sleep(FRAME_WAIT_MS * 3);

    const events = await deviceEvents();
    assert.equal(events.length, 1);
    assert.equal(events[0].data.type, 'litterbox_use');
    assert.equal(events[0].pet_id, petId);
    assert.equal(events[0].raw_data?.[0], 2);
    assert.equal(
      events[0].data.type === 'litterbox_use' && events[0].data.device_verdict,
      undefined,
    );
  });

  it('prefers the device record over native scoring', async () => {
    runNativeSession(VISIT_ID * 1000 + 500);
    const { bytes, frame } = frameFor(weights);
    assert.equal(await tracker.ingestFrame(frame, bytes), 'recorded_visit');
    await sleep(FRAME_WAIT_MS * 3);

    const events = await deviceEvents();
    assert.equal(events.length, 1);
    const [visit] = events;
    assert.equal(visit.timestamp.getTime(), VISIT_ID * 1000);
    assert.equal(visit.pet_id, petId);
    assert.equal(visit.data.type, 'litterbox_use');
    if (visit.data.type !== 'litterbox_use') return;
    assert.equal(visit.data.elimination_type, 'urination');
    assert.equal(visit.data.elimination_weight, 30);
    assert.equal(visit.data.sample_rate_hz, 10);
    assert.deepEqual(visit.data.device_verdict, {
      visit_id: VISIT_ID,
      elimination_type: 'urination',
      cat_index: 0,
      cat_weight: CAT_G,
      waste_weight: 30,
      segments: [
        { state: 'entering', start: 0, end: 24 },
        {
          state: 'eliminating',
          start: 25,
          end: 145,
          elimination_type: 'urination',
        },
      ],
      firmware: 'CristianChelu.LitterboxMonitor esp32s3.hx711',
    });

    const raw = decodeLitterboxRawData(visit.raw_data!);
    assert.equal(raw?.version, 3);
    assert.equal(raw?.context.wasteWeight, 55);
    assert.equal(raw?.deviceVisit?.trailer.id, VISIT_ID);
    assert.equal(raw?.weights.length, weights.length);
  });

  it('records the visit from a record alone, with no native session', async () => {
    const { bytes, frame } = frameFor(weights);
    assert.equal(await tracker.ingestFrame(frame, bytes), 'recorded_visit');
    assert.equal((await deviceEvents()).length, 1);
  });

  it('dates a record by its end, not by an id that is not a timestamp', async () => {
    // Firmware before the fix sent millis() since boot as the id.
    runNativeSession(VISIT_ID * 1000 + 500);
    const { bytes, frame } = frameFor(weights, { id: 516_995 });
    assert.equal(await tracker.ingestFrame(frame, bytes), 'recorded_visit');
    await sleep(FRAME_WAIT_MS * 3);

    const events = await deviceEvents();
    assert.equal(events.length, 1);
    assert.equal(events[0].timestamp.getTime(), VISIT_ID * 1000);
  });

  it('attaches a late record to the natively scored visit', async () => {
    runNativeSession(VISIT_ID * 1000 + 500);
    await sleep(FRAME_WAIT_MS * 3);
    const before = await deviceEvents();
    assert.equal(before.length, 1);

    const { bytes, frame } = frameFor(weights);
    assert.equal(
      await tracker.ingestFrame(frame, bytes),
      'attached_to_existing',
    );

    const events = await deviceEvents();
    assert.equal(events.length, 1);
    assert.equal(events[0].id, before[0].id);
    assert.equal(events[0].raw_data?.[0], 3);
    assert.equal(
      events[0].data.type === 'litterbox_use' &&
        events[0].data.device_verdict?.visit_id,
      VISIT_ID,
    );
  });

  it('attaches a late record to the nearest of two close visits', async () => {
    runNativeSession(VISIT_ID * 1000 - 29_000);
    await sleep(FRAME_WAIT_MS * 3);
    runNativeSession(VISIT_ID * 1000 + 500);
    await sleep(FRAME_WAIT_MS * 3);
    const before = await deviceEvents();
    assert.equal(before.length, 2);

    const { bytes, frame } = frameFor(weights);
    assert.equal(
      await tracker.ingestFrame(frame, bytes),
      'attached_to_existing',
    );

    const [earlier, later] = await deviceEvents();
    assert.equal(earlier.raw_data?.[0], 2);
    assert.equal(later.id, before[1].id);
    assert.equal(later.raw_data?.[0], 3);
  });

  it('a record arriving mid native scoring attaches instead of doubling', async () => {
    runNativeSession(VISIT_ID * 1000 + 500);
    await sleep(FRAME_WAIT_MS + 20);
    const { bytes, frame } = frameFor(weights);
    assert.equal(
      await tracker.ingestFrame(frame, bytes),
      'attached_to_existing',
    );
    assert.equal((await deviceEvents()).length, 1);
  });

  it('ignores a record it has already stored', async () => {
    const { bytes, frame } = frameFor(weights);
    await tracker.ingestFrame(frame, bytes);
    assert.equal(await tracker.ingestFrame(frame, bytes), 'duplicate');
    assert.equal((await deviceEvents()).length, 1);
  });

  it('records a visit that starts within the slack of one already recorded', async () => {
    const first = frameFor(weights.slice(0, 110), {
      visit: { ...trailerFor(weights).visit!, type: 'no_elimination' },
    });
    assert.equal(
      await tracker.ingestFrame(first.frame, first.bytes),
      'recorded_visit',
    );

    const secondId = VISIT_ID + 27;
    runNativeSession(secondId * 1000 + 500);
    const second = frameFor(weights, {
      id: secondId,
      ended: secondId + Math.round(weights.length / 10),
    });
    assert.equal(
      await tracker.ingestFrame(second.frame, second.bytes),
      'recorded_visit',
    );
    await sleep(FRAME_WAIT_MS * 3);

    const events = await deviceEvents();
    assert.deepEqual(
      events.map(
        (event) =>
          event.data.type === 'litterbox_use' &&
          event.data.device_verdict?.visit_id,
      ),
      [VISIT_ID, secondId],
    );
  });

  it('records maintenance that follows a recorded visit within the slack', async () => {
    const visit = frameFor(weights);
    await tracker.ingestFrame(visit.frame, visit.bytes);

    const scoopId = VISIT_ID + 20;
    const scoop = frameFor(
      weights.map((w) => w - 100),
      {
        id: scoopId,
        ended: scoopId + Math.round(weights.length / 10),
        visit: null,
        box: {
          ...trailerFor(weights).box,
          kind: 'scoop',
          level: 3000,
          box: 1500,
          scooped: true,
        },
      },
    );
    assert.equal(
      await tracker.ingestFrame(scoop.frame, scoop.bytes),
      'recorded_maintenance',
    );
    assert.equal((await deviceEvents()).length, 2);
  });

  it('a record from a device without a clock still matches by time', async () => {
    const { bytes, frame } = frameFor(weights, { id: 0 });
    await tracker.ingestFrame(frame, bytes);
    assert.equal(await tracker.ingestFrame(frame, bytes), 'duplicate');
    assert.equal((await deviceEvents()).length, 1);
  });

  it('records box maintenance from the device box verdict', async () => {
    const scoop = frameFor(
      weights.map((w) => w - 100),
      {
        visit: null,
        box: {
          kind: 'scoop',
          level: 3000,
          added: 0,
          box: 1500,
          zero_valid: true,
          zero: 2,
          absent: false,
          scooped: true,
        },
      },
    );
    assert.equal(
      await tracker.ingestFrame(scoop.frame, scoop.bytes),
      'recorded_maintenance',
    );

    const topUp = frameFor(weights, {
      id: VISIT_ID + 3600,
      ended: VISIT_ID + 3660,
      visit: null,
      box: {
        kind: 'top_up',
        level: 3400,
        added: 412.4,
        box: 1500,
        zero_valid: false,
        zero: 0,
        absent: false,
        scooped: false,
      },
    });
    assert.equal(
      await tracker.ingestFrame(topUp.frame, topUp.bytes),
      'recorded_maintenance',
    );

    const events = await deviceEvents();
    assert.deepEqual(
      events.map((event) => event.data),
      [
        { type: 'litterbox_maintenance', maintenance_type: 'scoop' },
        {
          type: 'litterbox_maintenance',
          maintenance_type: 'litter_addition',
          litter_amount: 412,
        },
      ],
    );
  });

  it('records a lifted box as maintenance with its samples', async () => {
    const { bytes, frame } = frameFor(
      weights.map(() => -9300),
      {
        visit: null,
        box: {
          kind: 'lifted',
          level: 4600,
          added: 0,
          box: 0,
          zero_valid: false,
          zero: 0,
          absent: true,
          scooped: false,
        },
      },
    );
    assert.equal(
      await tracker.ingestFrame(frame, bytes),
      'recorded_maintenance',
    );

    const [event] = await deviceEvents();
    assert.deepEqual(event.data, {
      type: 'litterbox_maintenance',
      maintenance_type: 'lifted',
    });
    assert.equal(
      decodeLitterboxRawData(event.raw_data)?.weights.length,
      weights.length,
    );
  });

  it('keeps a record too short to be a visit, unscored and unattributed', async () => {
    const { bytes, frame } = frameFor(weights.slice(0, 40), {
      visit: null,
      long_enough: false,
    });
    assert.equal(await tracker.ingestFrame(frame, bytes), 'recorded_activity');

    const [event] = await deviceEvents();
    assert.equal(event.pet_id, null);
    assert.equal(
      event.data.type === 'litterbox_use' && event.data.elimination_type,
      'no_elimination',
    );
    assert.equal(decodeLitterboxRawData(event.raw_data)?.weights.length, 40);
  });

  it('ignores a short record it has already stored', async () => {
    const { bytes, frame } = frameFor(weights.slice(0, 40), {
      visit: null,
      long_enough: false,
    });
    await tracker.ingestFrame(frame, bytes);
    assert.equal(await tracker.ingestFrame(frame, bytes), 'duplicate');
    assert.equal((await deviceEvents()).length, 1);
  });

  it('a continued record supplies the waste of the visit it continues', async () => {
    // The cat sat through the device timeout: the record closes with it
    // still on the scale.
    const sitting = frameFor([...weights.slice(0, 150), CAT_G, CAT_G, CAT_G]);
    assert.equal(
      await tracker.ingestFrame(sitting.frame, sitting.bytes),
      'recorded_visit',
    );
    let [visit] = await deviceEvents();
    assert.equal(
      visit.data.type === 'litterbox_use' && visit.data.elimination_weight,
      undefined,
    );

    const leaving = frameFor([CAT_G, CAT_G, 2000, 400, 31, 31, 31], {
      id: VISIT_ID + 130,
      ended: VISIT_ID + 145,
      duration: 15,
      continued: true,
      visit: null,
    });
    assert.equal(
      await tracker.ingestFrame(leaving.frame, leaving.bytes),
      'patched_continued',
    );

    [visit] = await deviceEvents();
    assert.equal(
      visit.data.type === 'litterbox_use' && visit.data.elimination_weight,
      31,
    );
  });

  it('keeps the samples of a continued record beside the visit it patches', async () => {
    const sitting = frameFor([...weights.slice(0, 150), CAT_G, CAT_G, CAT_G]);
    await tracker.ingestFrame(sitting.frame, sitting.bytes);
    const leaving = frameFor([CAT_G, CAT_G, 2000, 400, 31, 31, 31], {
      id: VISIT_ID + 130,
      ended: VISIT_ID + 145,
      duration: 15,
      continued: true,
      visit: null,
    });
    await tracker.ingestFrame(leaving.frame, leaving.bytes);

    const events = await deviceEvents();
    assert.equal(events.length, 2);
    assert.equal(events[1].pet_id, null);
    assert.deepEqual(decodeLitterboxRawData(events[1].raw_data)?.weights, [
      CAT_G,
      CAT_G,
      2000,
      400,
      31,
      31,
      31,
    ]);
  });

  it('cancels native scoring only for the session the record covers', async () => {
    // An old record, replayed from the device journal, must not silence a
    // session that started an hour later.
    runNativeSession((VISIT_ID + 3600) * 1000);
    const stale = frameFor(weights);
    await tracker.ingestFrame(stale.frame, stale.bytes);
    await sleep(FRAME_WAIT_MS * 3);

    const events = await deviceEvents();
    assert.equal(events.length, 2);
    assert.deepEqual(
      events.map((event) => event.timestamp.getTime()),
      [VISIT_ID * 1000, (VISIT_ID + 3600) * 1000],
    );
  });

  it('keeps the weight measurement it derives under the visit', async () => {
    const { bytes, frame } = frameFor(weights);
    await tracker.ingestFrame(frame, bytes);
    const children = await ctx.db
      .selectFrom('event')
      .select(['pet_id', 'data'])
      .where('device_id', '=', deviceId)
      .where('parent_event_id', 'is not', null)
      .where('type', '=', 'weight_measurement')
      .execute();
    assert.equal(children.length, 1);
    assert.equal(children[0].pet_id, petId);
  });

  describe('with a cat too far from every known weight', () => {
    const heavier = weights.map((grams) => grams * 1.22);

    const recorded = async (grams: number[]) => {
      const { bytes, frame } = frameFor(grams);
      await tracker.ingestFrame(frame, bytes);
      const [visit] = await deviceEvents();
      assert.ok(visit?.data.type === 'litterbox_use');
      assert.equal(visit.pet_id, null);
      const weight = await ctx.db
        .selectFrom('event')
        .select(['pet_id', 'data'])
        .where('parent_event_id', '=', visit.id)
        .executeTakeFirst();
      return { visit: visit.data, weight };
    };

    it('files what it weighed under nobody', async () => {
      const { weight } = await recorded(heavier);

      assert.ok(weight?.data.type === 'weight_measurement');
      assert.equal(weight.pet_id, null);
      const expected = CAT_G * 1.22;
      assert.ok(
        Math.abs(weight.data.weight - expected) < 20,
        `${weight.data.weight} g is not about ${expected} g`,
      );
    });

    it('still tells what it did', async () => {
      const { visit } = await recorded(heavier);

      assert.equal(visit.elimination_type, 'urination');
    });

    it('files no weight for one that only stood half in for a while', async () => {
      // Six seconds still at half its weight, then gone.
      const halfIn = [
        ...Array.from({ length: 30 }, (_, i) => i * 70),
        ...Array.from({ length: 60 }, (_, i) => 2100 + (i % 2)),
        ...Array.from({ length: 30 }, () => 0),
      ];

      const { visit, weight } = await recorded(halfIn);

      assert.equal(weight, undefined);
      assert.equal(visit.elimination_type, 'no_elimination');
    });
  });

  describe('with a second cat of nearly the same weight', () => {
    let twinId: number;

    before(async () => {
      twinId = (await insertPet(ctx.db, { name: 'Twin' })).id;
    });

    const weighTwin = (weight: number) =>
      insertWeightMeasurementEvent(ctx.db, {
        pet_id: twinId,
        weight,
        timestamp: new Date((VISIT_ID - 86_400) * 1000),
      });

    const recordedVisit = async () => {
      const { bytes, frame } = frameFor(weights);
      await tracker.ingestFrame(frame, bytes);
      const [visit] = await deviceEvents();
      assert.ok(visit);
      const weight = await ctx.db
        .selectFrom('event')
        .select(['pet_id', 'data'])
        .where('parent_event_id', '=', visit.id)
        .executeTakeFirst();
      return { visit, weight };
    };

    it('names nobody, and files the weight under nobody', async () => {
      await weighTwin(CAT_G + 60);
      const { visit, weight } = await recordedVisit();

      assert.equal(visit.pet_id, null);
      assert.equal(visit.caused_by, 'unknown');
      assert.ok(weight);
      assert.equal(weight.pet_id, null);
    });

    it('gives the visit and its weight to the cat the camera names', async () => {
      await weighTwin(CAT_G + 60);
      const { visit } = await recordedVisit();
      await recordIdentification(
        ctx.db,
        visit.id,
        {
          pet_id: twinId,
          caused_by: 'pet',
          pet_name: 'Twin',
          raw_response: 'Twin',
        },
        'mock-model',
      );

      const named = await ctx.db
        .selectFrom('event')
        .select(['type', 'pet_id', 'attributed_by'])
        .where('device_id', '=', deviceId)
        .orderBy('id')
        .execute();
      assert.deepEqual(named, [
        { type: 'litterbox_use', pet_id: twinId, attributed_by: 'recognizer' },
        {
          type: 'weight_measurement',
          pet_id: twinId,
          attributed_by: 'recognizer',
        },
      ]);
    });

    it('still names the cat when the other is further than a day’s swing', async () => {
      await weighTwin(CAT_G + 400);
      const { visit } = await recordedVisit();

      assert.equal(visit.pet_id, petId);
    });
  });
});
