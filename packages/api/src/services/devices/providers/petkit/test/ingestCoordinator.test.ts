import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { sql, type Kysely } from 'kysely';
import type { PetKitAccountConfig, PetKitSyncConfig } from 'shared';

import { testAccountDeps } from '../../../../../../test/helpers/accountDeps.ts';
import {
  insertDevice,
  insertPet,
  insertProviderAccount,
} from '../../../../../../test/helpers/fixtures.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../../../../../../test/helpers/testDb.ts';
import type {
  FeederDispenseRecord,
  FeederEatRecord,
} from '../../../../../lib/petkit/types/feeder.ts';
import type {
  LitterVisitRecord,
  PetOutGraphEntry,
} from '../../../../../lib/petkit/types/litter.ts';
import type { Database } from '../../../../../database/index.ts';
import { attributionColumns } from '../../../../../domain/eventAttribution.ts';
import {
  deleteEvent,
  moveThroughSaves,
  saveEdit,
} from '../../../../history/changeEvent.ts';
import { loadHistory } from '../../../../history/eventHistory.ts';
import { savesOf } from '../../../../history/replay.ts';
import type { Device } from '../../../types.ts';
import { ActivityBridge } from '../ActivityBridge.ts';
import { PetKitIngestCoordinator } from '../PetKitIngestCoordinator.ts';

const CLOUD_PET_ID = '88';

interface Harness {
  ctx: TestDbContext;
  bridge: ActivityBridge;
  coordinator: PetKitIngestCoordinator;
  device: Device;
  petId: number;
}

async function createHarness(): Promise<Harness> {
  const ctx = await createTestDb();
  // Silences the logged ingest failures the tests inject.
  const deps = testAccountDeps(ctx, {
    logger: { ...console, error: () => {} },
  });
  const account = await insertProviderAccount(ctx.db, {
    provider: 'petkit',
    name: 'PetKit Test',
  });
  const device = await insertDevice(ctx.db, {
    provider_account_id: account.id,
    external_id: 'pk-1',
    name: 'Litter Box',
    type: 'litterbox',
  });
  const pet = await insertPet(ctx.db, { name: 'Mochi' });

  const accountConfig: PetKitAccountConfig = {
    username: 'user',
    password: 'pass',
    pet_links: [{ external_pet_id: CLOUD_PET_ID, pet_id: pet.id }],
  };
  let sync: PetKitSyncConfig = {};
  const bridge = new ActivityBridge(deps.eventBus);
  const coordinator = new PetKitIngestCoordinator({
    deps,
    activityBridge: bridge,
    getAccountConfig: () => accountConfig,
    getSync: () => sync,
    persistCursor: async (kind, externalId, next) => {
      const key = kind === 'litter' ? 'litter_cursors' : 'feed_cursors';
      sync = { ...sync, [key]: { ...sync[key], [externalId]: next } };
    },
  });

  return { ctx, bridge, coordinator, device, petId: pet.id };
}

/** Fails the insert of the record whose cloud event id is `eventId`. */
async function failInsertsOf(ctx: TestDbContext, eventId: string) {
  await sql`
    CREATE TRIGGER fail_petkit_ingest
    BEFORE INSERT ON event_record
    WHEN instr(NEW.provider_data, ${sql.lit(`"${eventId}"`)}) > 0
    BEGIN
      SELECT RAISE(ABORT, 'injected insert failure');
    END
  `.execute(ctx.db);
  return () => sql`DROP TRIGGER fail_petkit_ingest`.execute(ctx.db);
}

/** The device's top-level events, oldest first; a visit's weight child is left out. */
async function storedEvents(h: Harness) {
  const rows = await h.ctx.db
    .selectFrom('event')
    .select(['timestamp', 'pet_id', 'attributed_by', 'human_reviewed'])
    .where('device_id', '=', h.device.id)
    .where('parent_event_id', 'is', null)
    .orderBy('timestamp')
    .execute();
  return rows.map((row) => ({
    second: Math.round(row.timestamp.getTime() / 1000),
    petId: row.pet_id,
    attributedBy: row.attributed_by,
    humanReviewed: row.human_reviewed,
  }));
}

async function storedSeconds(h: Harness): Promise<number[]> {
  return (await storedEvents(h)).map((event) => event.second);
}

async function storedPets(h: Harness): Promise<[number, number | null][]> {
  return (await storedEvents(h)).map((event) => [event.second, event.petId]);
}

function graphEntry(options: {
  eventId: string;
  timeIn: number;
  timeOut: number;
}): PetOutGraphEntry {
  return {
    eventId: options.eventId,
    petId: null,
    petName: null,
    duration: options.timeOut - options.timeIn,
    time: options.timeIn,
    content: {
      timeIn: options.timeIn,
      timeOut: options.timeOut,
      petWeight: 4200,
    },
  };
}

function visitRecord(options: {
  eventId: string;
  timeIn: number;
  timeOut: number;
}): LitterVisitRecord {
  return {
    eventId: options.eventId,
    deviceId: 99,
    petId: null,
    petName: null,
    duration: options.timeOut - options.timeIn,
    timestamp: options.timeOut,
    content: {
      timeIn: options.timeIn,
      timeOut: options.timeOut,
      petWeight: 4200,
    },
  };
}

function feedRecord(options: {
  eventId: string;
  eatStartTime: number;
  eatEndTime: number;
}): FeederEatRecord {
  return {
    eventId: options.eventId,
    deviceId: 99,
    petId: null,
    eatStartTime: options.eatStartTime,
    eatEndTime: options.eatEndTime,
    eatWeight: null,
    duration: options.eatEndTime - options.eatStartTime,
  };
}

const T_BASE = 1_750_000_000;

describe('PetKit record ingest', () => {
  let h: Harness;

  beforeEach(async () => {
    h = await createHarness();
  });

  afterEach(async () => {
    await destroyTestDb(h.ctx);
  });

  it('stores a litter record seen on two refreshes once', async () => {
    const entry = graphEntry({
      eventId: 'g-1',
      timeIn: T_BASE,
      timeOut: T_BASE + 60,
    });

    await h.coordinator.ingestLitterRecords(h.device, [entry], [], new Map());
    await h.coordinator.ingestLitterRecords(h.device, [entry], [], new Map());

    assert.deepEqual(await storedSeconds(h), [T_BASE + 60]);
  });

  it('stores a button feed the cloud gives no event id once across refreshes', async () => {
    const press: FeederDispenseRecord = {
      eventId: null,
      deviceId: 99,
      plannedAmount: 10,
      dispensedAmount: 10,
      dispensedAt: T_BASE,
      outcome: 'dispensed',
      src: 4,
    };
    const laterPress = { ...press, dispensedAt: T_BASE + 3600 };

    await h.coordinator.ingestFeedRecords(h.device, [], [press], new Map());
    await h.coordinator.ingestFeedRecords(
      h.device,
      [],
      [press, laterPress],
      new Map(),
    );

    assert.deepEqual(await storedSeconds(h), [T_BASE, T_BASE + 3600]);
  });

  it("records the cat's weight under its visit", async () => {
    const visit = graphEntry({
      eventId: 'g-1',
      timeIn: T_BASE,
      timeOut: T_BASE + 60,
    });

    await h.coordinator.ingestLitterRecords(h.device, [visit], [], new Map());

    const weights = await h.ctx.db
      .selectFrom('event')
      .select(['data', 'parent_event_id'])
      .where('device_id', '=', h.device.id)
      .where('type', '=', 'weight_measurement')
      .execute();
    assert.deepEqual(
      weights.map((row) => [row.data, row.parent_event_id != null]),
      [[{ type: 'weight_measurement', weight: 4200 }, true]],
    );
  });

  it('names the pet on a stored record once the cloud names it', async () => {
    const unnamed = graphEntry({
      eventId: 'g-1',
      timeIn: T_BASE,
      timeOut: T_BASE + 60,
    });
    await h.coordinator.ingestLitterRecords(h.device, [unnamed], [], new Map());

    await h.coordinator.ingestLitterRecords(
      h.device,
      [{ ...unnamed, petId: CLOUD_PET_ID }],
      [],
      new Map(),
    );

    assert.deepEqual(await storedPets(h), [[T_BASE + 60, h.petId]]);
  });

  it('leaves a stored record a person reviewed without a pet', async () => {
    const unnamed = graphEntry({
      eventId: 'g-1',
      timeIn: T_BASE,
      timeOut: T_BASE + 60,
    });
    await h.coordinator.ingestLitterRecords(h.device, [unnamed], [], new Map());
    await h.ctx.db
      .updateTable('event_record')
      .set({ human_reviewed: true })
      .where('device_id', '=', h.device.id)
      .execute();

    await h.coordinator.ingestLitterRecords(
      h.device,
      [{ ...unnamed, petId: CLOUD_PET_ID }],
      [],
      new Map(),
    );

    assert.deepEqual(await storedPets(h), [[T_BASE + 60, null]]);
  });

  it('leaves a stored record a person attributed without a pet', async () => {
    const unnamed = graphEntry({
      eventId: 'g-1',
      timeIn: T_BASE,
      timeOut: T_BASE + 60,
    });
    await h.coordinator.ingestLitterRecords(h.device, [unnamed], [], new Map());
    await h.ctx.db
      .updateTable('event_record')
      .set({ attributed_by: 'manual' })
      .where('device_id', '=', h.device.id)
      .execute();

    await h.coordinator.ingestLitterRecords(
      h.device,
      [{ ...unnamed, petId: CLOUD_PET_ID }],
      [],
      new Map(),
    );

    assert.deepEqual(await storedPets(h), [[T_BASE + 60, null]]);
  });

  describe('when the cloud names the cat after a person had the last word', () => {
    const unnamed = graphEntry({
      eventId: 'g-1',
      timeIn: T_BASE,
      timeOut: T_BASE + 60,
    });
    const ingest = (entry: PetOutGraphEntry) =>
      h.coordinator.ingestLitterRecords(h.device, [entry], [], new Map());

    /** Stores the visit unnamed, lets `act` save on it, then the cloud names it. */
    const namedAfter = async (
      act: (trx: Kysely<Database>, visitId: number) => Promise<unknown>,
    ) => {
      await ingest(unnamed);
      const { id } = await h.ctx.db
        .selectFrom('event')
        .select('id')
        .where('type', '=', 'litterbox_use')
        .executeTakeFirstOrThrow();
      await h.ctx.db.transaction().execute((trx) => act(trx, id));
      await ingest({ ...unnamed, petId: CLOUD_PET_ID });
      return id;
    };
    const undo = async (visitId: number) => {
      const { undoable } = savesOf(await loadHistory(h.ctx.db, visitId));
      assert.ok(undoable);
      await moveThroughSaves(h.ctx.db, visitId, 'undo', undoable);
    };

    it('shows that cat once their answer is undone', async () => {
      const other = await insertPet(h.ctx.db, { name: 'Other' });
      const visitId = await namedAfter((trx, id) =>
        saveEdit(trx, id, (state) => ({
          ...state,
          who: attributionColumns('pet', other.id, 'manual'),
        })),
      );
      assert.deepEqual(await storedPets(h), [[T_BASE + 60, other.id]]);

      await undo(visitId);

      assert.deepEqual(await storedPets(h), [[T_BASE + 60, h.petId]]);
    });

    it('shows that cat once their delete is undone', async () => {
      const visitId = await namedAfter(deleteEvent);
      assert.deepEqual(await storedPets(h), []);

      await undo(visitId);

      assert.deepEqual(await storedPets(h), [[T_BASE + 60, h.petId]]);
    });
  });

  it('leaves a cat another source named', async () => {
    const other = await insertPet(h.ctx.db, { name: 'Other' });
    const unnamed = graphEntry({
      eventId: 'g-1',
      timeIn: T_BASE,
      timeOut: T_BASE + 60,
    });
    await h.coordinator.ingestLitterRecords(h.device, [unnamed], [], new Map());
    await h.ctx.db
      .updateTable('event_record')
      .set(attributionColumns('pet', other.id, 'recognizer'))
      .where('device_id', '=', h.device.id)
      .execute();

    await h.coordinator.ingestLitterRecords(
      h.device,
      [{ ...unnamed, petId: CLOUD_PET_ID }],
      [],
      new Map(),
    );

    assert.deepEqual(await storedPets(h), [[T_BASE + 60, other.id]]);
  });

  it('stores a visit the records and the graph both list once, from the record', async () => {
    const record = visitRecord({
      eventId: 'v-1',
      timeIn: T_BASE,
      timeOut: T_BASE + 60,
    });
    const graphCopy = graphEntry({
      eventId: 'g-1',
      timeIn: T_BASE,
      timeOut: T_BASE + 55,
    });

    await h.coordinator.ingestLitterRecords(
      h.device,
      [graphCopy],
      [record],
      new Map(),
    );

    assert.deepEqual(await storedSeconds(h), [T_BASE + 60]);
  });

  it("names a stored visit's pet from the graph's copy", async () => {
    const record = visitRecord({
      eventId: 'v-1',
      timeIn: T_BASE,
      timeOut: T_BASE + 60,
    });
    const graphCopy = {
      ...graphEntry({ eventId: 'g-1', timeIn: T_BASE, timeOut: T_BASE + 55 }),
      petId: CLOUD_PET_ID,
    };

    await h.coordinator.ingestLitterRecords(
      h.device,
      [graphCopy],
      [record],
      new Map(),
    );

    assert.deepEqual(await storedPets(h), [[T_BASE + 60, h.petId]]);
  });

  it('leaves a visit the cloud named for a person to review', async () => {
    const named = {
      ...visitRecord({ eventId: 'v-1', timeIn: T_BASE, timeOut: T_BASE + 60 }),
      petId: CLOUD_PET_ID,
    };

    await h.coordinator.ingestLitterRecords(h.device, [], [named], new Map());

    assert.deepEqual(await storedEvents(h), [
      {
        second: T_BASE + 60,
        petId: h.petId,
        attributedBy: 'recognizer',
        humanReviewed: false,
      },
    ]);
  });

  it('retries a litter graph record whose insert failed on the next refresh', async () => {
    const older = graphEntry({
      eventId: 'g-old',
      timeIn: T_BASE,
      timeOut: T_BASE + 60,
    });
    const newer = graphEntry({
      eventId: 'g-new',
      timeIn: T_BASE + 3600,
      timeOut: T_BASE + 3660,
    });
    const restore = await failInsertsOf(h.ctx, 'g-old');
    await h.coordinator.ingestLitterRecords(
      h.device,
      [newer, older],
      [],
      new Map(),
    );
    await restore();

    await h.coordinator.ingestLitterRecords(
      h.device,
      [newer, older],
      [],
      new Map(),
    );

    assert.deepEqual(await storedSeconds(h), [T_BASE + 60, T_BASE + 3660]);
  });

  it('retries a litter visit record whose insert failed on the next refresh', async () => {
    const older = visitRecord({
      eventId: 'v-old',
      timeIn: T_BASE,
      timeOut: T_BASE + 60,
    });
    const newer = visitRecord({
      eventId: 'v-new',
      timeIn: T_BASE + 3600,
      timeOut: T_BASE + 3660,
    });
    const restore = await failInsertsOf(h.ctx, 'v-old');
    await h.coordinator.ingestLitterRecords(
      h.device,
      [],
      [newer, older],
      new Map(),
    );
    await restore();

    await h.coordinator.ingestLitterRecords(
      h.device,
      [],
      [newer, older],
      new Map(),
    );

    assert.deepEqual(await storedSeconds(h), [T_BASE + 60, T_BASE + 3660]);
  });

  it('retries a meal whose insert failed on the next refresh', async () => {
    const older = feedRecord({
      eventId: 'f-old',
      eatStartTime: T_BASE,
      eatEndTime: T_BASE + 30,
    });
    const newer = feedRecord({
      eventId: 'f-new',
      eatStartTime: T_BASE + 3600,
      eatEndTime: T_BASE + 3630,
    });
    const restore = await failInsertsOf(h.ctx, 'f-old');
    await h.coordinator.ingestFeedRecords(
      h.device,
      [newer, older],
      [],
      new Map(),
    );
    await restore();

    await h.coordinator.ingestFeedRecords(
      h.device,
      [newer, older],
      [],
      new Map(),
    );

    assert.deepEqual(await storedSeconds(h), [T_BASE + 30, T_BASE + 3630]);
  });

  // A meal set for later today and cancelled now carries its planned time.
  const cancelledLater: FeederDispenseRecord = {
    eventId: 'd-cancelled',
    deviceId: 99,
    plannedAmount: 10,
    dispensedAmount: 0,
    dispensedAt: T_BASE + 6 * 3600,
    outcome: 'skipped',
    src: 1,
  };
  const served: FeederDispenseRecord = {
    ...cancelledLater,
    eventId: 'd-served',
    dispensedAmount: 9,
    dispensedAt: T_BASE + 60,
    outcome: 'dispensed',
  };

  it('still stores a meal dispensed before a cancelled later one', async () => {
    await h.coordinator.ingestFeedRecords(
      h.device,
      [],
      [cancelledLater, served],
      new Map(),
    );
    const servedLater: FeederDispenseRecord = {
      ...served,
      eventId: 'd-served-later',
      dispensedAt: T_BASE + 3600,
    };

    await h.coordinator.ingestFeedRecords(
      h.device,
      [],
      [servedLater],
      new Map(),
    );

    assert.ok((await storedSeconds(h)).includes(T_BASE + 3600));
  });
});

describe('PetKit session attribution', () => {
  let h: Harness;

  beforeEach(async () => {
    h = await createHarness();
  });

  afterEach(async () => {
    await destroyTestDb(h.ctx);
  });

  it('names a visit after the pet the cloud found during its session', async () => {
    const sessionStart = Math.floor(Date.now() / 1000) - 60;
    h.bridge.updateLitterState(h.device.id, { petInTime: sessionStart });
    const times = { timeIn: sessionStart + 5, timeOut: sessionStart + 65 };
    // The pet-out graph names the cat while the box's own visit list does not.
    const namedInGraph = {
      ...graphEntry({ eventId: 'g-live', ...times }),
      petId: CLOUD_PET_ID,
    };
    await h.coordinator.pollLitterSessionIdentity(
      h.device.id,
      [namedInGraph],
      new Map(),
    );

    await h.coordinator.ingestLitterRecords(
      h.device,
      [],
      [visitRecord({ eventId: 'v-live', ...times })],
      new Map(),
    );

    assert.deepEqual(await storedPets(h), [[sessionStart + 65, h.petId]]);
  });

  it('names the session pet on the open-session litter record', async () => {
    const sessionStart = Math.floor(Date.now() / 1000) - 60;
    h.bridge.updateLitterState(h.device.id, { petInTime: sessionStart });
    h.bridge.setResolvedPet(h.device.id, {
      petId: h.petId,
      identification: 'cloud',
    });
    const live = graphEntry({
      eventId: 'g-live',
      timeIn: sessionStart + 5,
      timeOut: sessionStart + 65,
    });

    await h.coordinator.ingestLitterRecords(h.device, [live], [], new Map());

    assert.deepEqual(await storedPets(h), [[sessionStart + 65, h.petId]]);
  });

  it('keeps a session pet found by weight attributed to weight', async () => {
    const sessionStart = Math.floor(Date.now() / 1000) - 60;
    h.bridge.updateLitterState(h.device.id, { petInTime: sessionStart });
    h.bridge.setResolvedPet(h.device.id, {
      petId: h.petId,
      identification: 'weight',
    });
    const live = graphEntry({
      eventId: 'g-live',
      timeIn: sessionStart + 5,
      timeOut: sessionStart + 65,
    });

    await h.coordinator.ingestLitterRecords(h.device, [live], [], new Map());

    assert.deepEqual(
      (await storedEvents(h)).map((event) => event.attributedBy),
      ['weight'],
    );
  });

  it('leaves a visit that began well before the session unnamed', async () => {
    const sessionStart = Math.floor(Date.now() / 1000) - 60;
    h.bridge.updateLitterState(h.device.id, { petInTime: sessionStart });
    h.bridge.setResolvedPet(h.device.id, {
      petId: h.petId,
      identification: 'cloud',
    });
    // The previous cat's long visit, which the cloud closes just after the next cat steps in.
    const earlier = graphEntry({
      eventId: 'g-earlier',
      timeIn: sessionStart - 600,
      timeOut: sessionStart + 5,
    });

    await h.coordinator.ingestLitterRecords(h.device, [earlier], [], new Map());

    assert.deepEqual(await storedPets(h), [[sessionStart + 5, null]]);
  });

  it('does not name a stored record after the session pet when it comes round again', async () => {
    const sessionStart = Math.floor(Date.now() / 1000) - 60;
    const older = graphEntry({
      eventId: 'g-old',
      timeIn: sessionStart - 3600,
      timeOut: sessionStart - 3540,
    });
    await h.coordinator.ingestLitterRecords(h.device, [older], [], new Map());
    h.bridge.updateLitterState(h.device.id, { petInTime: sessionStart });
    h.bridge.setResolvedPet(h.device.id, {
      petId: h.petId,
      identification: 'cloud',
    });

    await h.coordinator.ingestLitterRecords(h.device, [older], [], new Map());

    assert.deepEqual(await storedPets(h), [[sessionStart - 3540, null]]);
  });

  it('names the session pet only on the open-session meal', async () => {
    h.bridge.updateFeederState(h.device.id, { eating: 1 });
    h.bridge.setResolvedPet(h.device.id, {
      petId: h.petId,
      identification: 'cloud',
    });
    const nowSeconds = Math.floor(Date.now() / 1000);
    const older = feedRecord({
      eventId: 'f-old',
      eatStartTime: nowSeconds - 3600,
      eatEndTime: nowSeconds - 3570,
    });
    const live = feedRecord({
      eventId: 'f-live',
      eatStartTime: nowSeconds,
      eatEndTime: nowSeconds + 30,
    });

    await h.coordinator.ingestFeedRecords(
      h.device,
      [older, live],
      [],
      new Map(),
    );

    assert.deepEqual(await storedPets(h), [
      [nowSeconds - 3570, null],
      [nowSeconds + 30, h.petId],
    ]);
  });
});
