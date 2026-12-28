import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { afterEach, describe, it, mock } from 'node:test';

import {
  eventCheckState,
  isRecord,
  ProductId,
  type GetEventsResponseDTO,
} from 'shared';

import { EventBus } from '../../src/services/devices/EventBus.ts';
import { recordExternalDeviceEvent } from '../../src/services/events/recordDeviceEvent.ts';
import { SurePetAccountManager } from '../../src/services/devices/providers/surepet/SurePetAccountManager.ts';
import {
  WeightContext,
  type WeightContextId,
} from '../../src/services/devices/providers/surepet/constants.ts';
import type { SurePetTimelineEntry } from '../../src/services/devices/providers/surepet/types.ts';
import {
  insertDevice,
  insertPet,
  insertProviderAccount,
} from '../helpers/fixtures.ts';
import {
  mockSurePetCloud,
  SUREPET_HOUSEHOLD_ID,
  SUREPET_STORED_TOKEN,
} from '../helpers/surePetCloud.ts';
import { testAccountDeps } from '../helpers/accountDeps.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const CLOUD_DEVICE_ID = 50002;
const TAG_ID = 80002;

/** A `PET_HAS_EATEN` timeline row: 5 g left bowl 0 under the given lid context. */
function mealEntry(
  id: number,
  context: WeightContextId | undefined,
): SurePetTimelineEntry {
  return {
    id,
    type: 22,
    data: '{"weight":{"food_type":[2,0],"target":[65,0]}}',
    created_at: '2026-09-20T08:00:00+00:00',
    pets: [{ id: 70002, tag_id: TAG_ID }],
    weights: [
      {
        id: id + 1,
        device_id: CLOUD_DEVICE_ID,
        tag_id: TAG_ID,
        context,
        duration: 89,
        created_at: '2026-09-20T08:00:00+00:00',
        frames: [{ index: 0, current_weight: 33, change: -5 }],
      },
    ],
  };
}

/** A `FEEDER_FILLED` timeline row: a person put 63 g into an empty bowl 0. */
const BOWL_FILLED: SurePetTimelineEntry = {
  id: 999,
  type: 21,
  data: '{"weight":{"count":1,"food_type":[2,0],"target":[65,0],"tare_value":null}}',
  created_at: '2026-09-20T07:00:00+00:00',
  weights: [
    {
      id: 1000,
      device_id: CLOUD_DEVICE_ID,
      tag_id: 0,
      context: WeightContext.USER_CLOSED,
      duration: 126,
      created_at: '2026-09-20T07:00:00+00:00',
      frames: [{ index: 0, current_weight: 63, change: 63 }],
    },
  ],
};

const quietLogger: Console = { ...console, log: () => {}, error: () => {} };

describe('SurePet attribution', () => {
  const contexts: TestDbContext[] = [];

  afterEach(async () => {
    mock.restoreAll();
    while (contexts.length) {
      const ctx = contexts.pop();
      if (ctx) await destroyTestDb(ctx);
    }
  });

  const setup = async (options: {
    linked: boolean;
    timeline: SurePetTimelineEntry[];
  }) => {
    const ctx = await createTestDb();
    contexts.push(ctx);
    const pet = await insertPet(ctx.db);
    const link = {
      external_pet_id: '70002',
      pet_id: pet.id,
      metadata: { tag_id: TAG_ID },
    };
    const credentials = { email: 'you@example.com', password: 'pw' };
    const account = await insertProviderAccount(ctx.db, {
      provider: 'surepet',
      name: 'Casa Whiskers',
      config: { ...credentials, pet_links: options.linked ? [link] : [] },
      runtime_state: {
        device_id: 'install',
        token: SUREPET_STORED_TOKEN,
        household_id: SUREPET_HOUSEHOLD_ID,
      },
    });
    const device = await insertDevice(ctx.db, {
      provider_account_id: account.id,
      external_id: String(CLOUD_DEVICE_ID),
      type: 'feeder',
      config: {
        product_id: ProductId.FEEDER_CONNECT,
        household_id: SUREPET_HOUSEHOLD_ID,
      },
    });
    mockSurePetCloud({ timeline: options.timeline });

    const backfillDone = async () => {
      const row = await ctx.db
        .selectFrom('provider_account')
        .select('runtime_state')
        .where('id', '=', account.id)
        .executeTakeFirstOrThrow();
      const sync = isRecord(row.runtime_state)
        ? row.runtime_state.sync
        : undefined;
      return isRecord(sync) && sync.feeding_timeline_backfill_done === true;
    };

    /** One process lifetime: start, let the timeline walk finish, stop. */
    const runManager = async () => {
      const stored = await ctx.db
        .selectFrom('provider_account')
        .selectAll()
        .where('id', '=', account.id)
        .executeTakeFirstOrThrow();
      const manager = new SurePetAccountManager(
        stored,
        testAccountDeps(ctx, { logger: quietLogger }),
      );
      await manager.initialize();
      const deadline = Date.now() + 5_000;
      while (!(await backfillDone())) {
        assert.ok(Date.now() < deadline, 'timeline walk never finished');
        await nextTurn();
      }
      await manager.shutdown();
    };

    // The app walks the timeline again after a feeder is registered anew.
    const forgetWalk = () =>
      ctx.db
        .updateTable('provider_account')
        .set({
          runtime_state: {
            device_id: 'install',
            token: SUREPET_STORED_TOKEN,
            household_id: SUREPET_HOUSEHOLD_ID,
          },
        })
        .where('id', '=', account.id)
        .execute();

    const linkTag = () =>
      ctx.db
        .updateTable('provider_account')
        .set({ config: { ...credentials, pet_links: [link] } })
        .where('id', '=', account.id)
        .execute();

    const rows = () =>
      ctx.db
        .selectFrom('event')
        .select(['id', 'pet_id', 'caused_by', 'attributed_by'])
        .where('device_id', '=', device.id)
        .where('type', 'in', ['food_intake', 'food_served'])
        .orderBy('id')
        .execute();

    /** The meal's mark as the timeline would draw it, from the events list. */
    const mealMark = async () => {
      const app = await createTestApp(ctx);
      try {
        const res = await app.inject({
          method: 'GET',
          url: `/api/events?device_id=${device.id}&eventType=food_intake`,
        });
        const [meal, ...rest] = res.json<GetEventsResponseDTO>().data;
        assert.equal(rest.length, 0);
        assert.ok(meal);
        return eventCheckState(meal);
      } finally {
        await app.close();
      }
    };

    return { ctx, pet, runManager, forgetWalk, linkTag, rows, mealMark };
  };

  it('never names a pet on a dubious reading, however often it is seen', async () => {
    const { runManager, rows } = await setup({
      linked: true,
      timeline: [mealEntry(1000, WeightContext.DUBIOUS_CLOSED)],
    });

    await runManager();
    await runManager();

    const [row, ...rest] = await rows();
    assert.equal(rest.length, 0);
    assert.equal(row?.pet_id, null);
    assert.equal(row?.caused_by, 'unknown');
  });

  it('keeps an intruder off our pet even when its tag is linked', async () => {
    const { runManager, rows } = await setup({
      linked: true,
      timeline: [mealEntry(1000, WeightContext.INTRUDER_CLOSED)],
    });

    await runManager();
    await runManager();

    const stored = await rows();
    assert.equal(stored.length, 1);
    assert.equal(stored[0]?.pet_id, null);
    assert.equal(stored[0]?.caused_by, 'other_animal');
  });

  it('leaves a meal unnamed while its tag is not linked', async () => {
    const { runManager, rows } = await setup({
      linked: false,
      timeline: [mealEntry(1000, WeightContext.PET_CLOSED)],
    });

    await runManager();

    const [row] = await rows();
    assert.ok(row);
    assert.equal(row.pet_id, null);
  });

  it('names the pet on a meal whose chip was already matched when it arrived', async () => {
    const { pet, runManager, rows } = await setup({
      linked: true,
      timeline: [mealEntry(1000, WeightContext.PET_CLOSED)],
    });

    await runManager();

    const [row] = await rows();
    assert.equal(row?.pet_id, pet.id);
    assert.equal(row?.caused_by, 'pet');
    assert.equal(row?.attributed_by, 'microchip');
  });

  it('marks a meal its chip named as identified, not as reviewed', async () => {
    const { runManager, mealMark } = await setup({
      linked: true,
      timeline: [mealEntry(1000, WeightContext.PET_CLOSED)],
    });

    await runManager();

    assert.equal(await mealMark(), 'pet-identified');
  });

  it('leaves a meal no chip named without a mark', async () => {
    const { runManager, mealMark } = await setup({
      linked: false,
      timeline: [mealEntry(1000, WeightContext.PET_CLOSED)],
    });

    await runManager();

    assert.equal(await mealMark(), 'none');
  });

  it('names the pet on the next start once its tag is linked, writing the whole decision', async () => {
    const { pet, runManager, linkTag, rows } = await setup({
      linked: false,
      timeline: [mealEntry(1000, WeightContext.PET_CLOSED)],
    });
    await runManager();

    await linkTag();
    await runManager();

    const [after] = await rows();
    assert.equal(after?.pet_id, pet.id);
    assert.equal(after?.caused_by, 'pet');
    assert.equal(after?.attributed_by, 'microchip');
  });

  it('can name the pet on a legacy row stored as unknown', async () => {
    const { pet, ctx, runManager, linkTag, rows } = await setup({
      linked: false,
      timeline: [mealEntry(1000, undefined)],
    });
    await runManager();
    // Rows stored before `caused_by` was written explicitly read `unknown`
    // when their tag was unlinked, with no attribution source.
    const [stored] = await rows();
    assert.ok(stored);
    await ctx.db
      .updateTable('event_record')
      .set({ caused_by: 'unknown', attributed_by: null })
      .where('id', '=', stored.id)
      .execute();

    await linkTag();
    await runManager();

    const [after] = await rows();
    assert.equal(after?.pet_id, pet.id);
    assert.equal(after?.caused_by, 'pet');
  });

  it('records a serving as a person’s doing', async () => {
    const { runManager, rows } = await setup({
      linked: true,
      timeline: [BOWL_FILLED],
    });

    await runManager();

    const stored = await rows();
    assert.equal(stored.length, 1);
    assert.equal(stored[0]?.caused_by, 'human');
    assert.equal(stored[0]?.pet_id, null);
    assert.equal(stored[0]?.attributed_by, null);
  });

  it('stores a serving seen on two walks once', async () => {
    const { runManager, forgetWalk, rows } = await setup({
      linked: true,
      timeline: [BOWL_FILLED],
    });

    await runManager();
    await forgetWalk();
    await runManager();

    assert.equal((await rows()).length, 1);
  });

  it('leaves another account’s meals to that account', async () => {
    const { ctx, runManager } = await setup({ linked: true, timeline: [] });
    const other = await insertProviderAccount(ctx.db, { provider: 'surepet' });
    const otherFeeder = await insertDevice(ctx.db, {
      provider_account_id: other.id,
      external_id: '50003',
      type: 'feeder',
    });
    await recordExternalDeviceEvent(
      { db: ctx.db, eventBus: new EventBus() },
      {
        deviceId: otherFeeder.id,
        data: { type: 'food_intake', food_type: 'dry', amount: 5 },
        external_id: 'other-account-meal',
        provider_data: {
          provider: 'surepet',
          tag_id: TAG_ID,
          weight_context: WeightContext.PET_CLOSED,
        },
      },
    );

    await runManager();

    const row = await ctx.db
      .selectFrom('event')
      .select('pet_id')
      .where('device_id', '=', otherFeeder.id)
      .executeTakeFirstOrThrow();
    assert.equal(row.pet_id, null);
  });
});
