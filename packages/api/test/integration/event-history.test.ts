import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { attributionColumns } from '../../src/domain/eventAttribution.ts';
import {
  type Answer,
  deleteEvent,
  recordAnswer,
  saveEdit,
} from '../../src/services/history/changeEvent.ts';
import type { EventState } from '../../src/services/history/eventState.ts';
import { loadHistory } from '../../src/services/history/eventHistory.ts';
import {
  insertDevice,
  insertFoodIntakeEvent,
  insertLitterboxEvent,
  insertPet,
  insertProviderAccount,
} from '../helpers/fixtures.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const weightFits = (...candidates: number[]): Answer => ({
  source: 'server',
  analyzer: 'weight-match',
  result: { candidates },
});
const cameraNames = (petId: number): Answer => ({
  source: 'recognizer',
  analyzer: 'mock-model',
  result: { candidates: [petId] },
});

const cameraCannotTell: Answer = {
  source: 'recognizer',
  analyzer: 'mock-model',
  result: { candidates: [], reply: 'unknown' },
};

describe('what sources say about an event', () => {
  let ctx: TestDbContext;
  let deviceId: number;
  let jazz: number;
  let luna: number;

  before(async () => {
    ctx = await createTestDb();
    const account = await insertProviderAccount(ctx.db);
    deviceId = (await insertDevice(ctx.db, { provider_account_id: account.id }))
      .id;
    jazz = (await insertPet(ctx.db, { name: 'Jazz' })).id;
    luna = (await insertPet(ctx.db, { name: 'Luna' })).id;
  });

  after(async () => {
    await destroyTestDb(ctx);
  });

  const attributionOf = (id: number) =>
    ctx.db
      .selectFrom('event')
      .select(['pet_id', 'caused_by', 'attributed_by'])
      .where('id', '=', id)
      .executeTakeFirstOrThrow();

  const answersTo = async (id: number) =>
    (await loadHistory(ctx.db, id)).filter(({ action }) => action === 'answer');

  it('keeps what was said before a re-analysis changed the answer', async () => {
    const visit = await insertLitterboxEvent(ctx.db, { pet_id: null });
    await recordAnswer(ctx.db, visit.id, weightFits(jazz));
    await recordAnswer(ctx.db, visit.id, weightFits(luna));

    assert.deepEqual(
      (await answersTo(visit.id)).map(({ result }) => result.candidates),
      [[jazz], [luna]],
    );
    assert.equal((await attributionOf(visit.id)).pet_id, luna);
  });

  it('stores nothing for a re-run that says the same', async () => {
    const visit = await insertLitterboxEvent(ctx.db, { pet_id: null });
    await recordAnswer(ctx.db, visit.id, weightFits(jazz));
    await recordAnswer(ctx.db, visit.id, weightFits(jazz));

    assert.equal((await answersTo(visit.id)).length, 1);
  });

  it('refuses to change a stored verdict', async () => {
    const visit = await insertLitterboxEvent(ctx.db, { pet_id: null });
    await recordAnswer(ctx.db, visit.id, weightFits(jazz));

    await assert.rejects(
      ctx.db
        .updateTable('event_history')
        .set({})
        .set((eb) => ({ id: eb.ref('id') }))
        .where('event_id', '=', visit.id)
        .execute(),
      /never changed/,
    );
  });

  it('goes with its event when that is deleted', async () => {
    const visit = await insertLitterboxEvent(ctx.db, { pet_id: null });
    await recordAnswer(ctx.db, visit.id, weightFits(jazz));
    await ctx.db
      .deleteFrom('event_record')
      .where('id', '=', visit.id)
      .execute();

    assert.deepEqual(await loadHistory(ctx.db, visit.id), []);
  });

  it('leaves a pet read from a chip alone', async () => {
    const visit = await insertLitterboxEvent(ctx.db, {
      pet_id: jazz,
      attributed_by: 'microchip',
    });
    await recordAnswer(ctx.db, visit.id, cameraNames(luna));

    assert.deepEqual(
      await attributionOf(visit.id),
      attributionColumns('pet', jazz, 'microchip'),
    );
  });

  describe('after a person answered who it was', () => {
    const answers = {
      'a guess they confirmed': () => ({
        pet_id: jazz,
        attributed_by: 'manual' as const,
      }),
      'a guess on an event they reviewed': () => ({
        pet_id: jazz,
        attributed_by: 'weight' as const,
        human_reviewed: true,
      }),
      'no pet, on an event they reviewed': () => ({
        pet_id: null,
        human_reviewed: true,
      }),
    };
    for (const [answer, seed] of Object.entries(answers)) {
      it(`keeps ${answer} when a re-run and the camera say otherwise`, async () => {
        const visit = await insertLitterboxEvent(ctx.db, seed());
        const answered = await attributionOf(visit.id);

        await recordAnswer(ctx.db, visit.id, weightFits(luna));
        await recordAnswer(ctx.db, visit.id, cameraNames(luna));

        assert.deepEqual(await attributionOf(visit.id), answered);
      });
    }
  });

  it('does not bring a cat back when only the waste is reported', async () => {
    const visit = await insertLitterboxEvent(ctx.db, { pet_id: null });
    await recordAnswer(ctx.db, visit.id, weightFits(jazz));
    // The owner then marked it unresolved.
    await ctx.db
      .updateTable('event_record')
      .set(attributionColumns('unknown', null, null))
      .where('id', '=', visit.id)
      .execute();
    await recordAnswer(ctx.db, visit.id, {
      source: 'device',
      analyzer: 'wastesense',
      result: { elimination_type: 'urination' },
    });

    assert.equal((await attributionOf(visit.id)).pet_id, null);
  });

  it('keeps the cat one look named when a later look cannot tell', async () => {
    const visit = await insertLitterboxEvent(ctx.db, { pet_id: null });
    await recordAnswer(ctx.db, visit.id, cameraNames(jazz));
    await recordAnswer(ctx.db, visit.id, cameraCannotTell);

    assert.equal((await attributionOf(visit.id)).pet_id, jazz);
  });

  it("keeps a cloud's own pick when the camera cannot tell", async () => {
    const visit = await insertLitterboxEvent(ctx.db, {
      pet_id: jazz,
      attributed_by: 'recognizer',
    });
    await recordAnswer(ctx.db, visit.id, cameraCannotTell);

    assert.equal((await attributionOf(visit.id)).pet_id, jazz);
  });

  it('settles a visit whose verdict names a pet deleted since', async () => {
    const gone = (await insertPet(ctx.db, { name: 'Gone' })).id;
    const visit = await insertLitterboxEvent(ctx.db, { pet_id: null });
    await recordAnswer(ctx.db, visit.id, weightFits(jazz, gone));
    await ctx.db.deleteFrom('pet').where('id', '=', gone).execute();
    await recordAnswer(ctx.db, visit.id, cameraNames(gone));

    assert.equal((await attributionOf(visit.id)).pet_id, jazz);
  });

  describe('when a machine reports values a person may have decided', () => {
    const wasteReads = (grams: number): Answer => ({
      source: 'device',
      analyzer: 'mock-box 1.0',
      result: {
        waste_weight_g: grams,
        changes: { data: { elimination_weight: grams } },
      },
    });
    const edit = (id: number, change: (state: EventState) => EventState) =>
      ctx.db.transaction().execute((trx) => saveEdit(trx, id, change));
    const visitData = async (id: number) => {
      const { data } = await ctx.db
        .selectFrom('event_record')
        .select('data')
        .where('id', '=', id)
        .executeTakeFirstOrThrow();
      assert.equal(data.type, 'litterbox_use');
      return data.type === 'litterbox_use' ? data : assert.fail();
    };
    const setWaste = (grams: number) => (state: EventState) => ({
      ...state,
      data:
        state.data.type === 'litterbox_use'
          ? { ...state.data, elimination_weight: grams }
          : state.data,
    });

    it('takes the value when nobody touched it', async () => {
      const visit = await insertLitterboxEvent(ctx.db, { pet_id: jazz });
      await recordAnswer(ctx.db, visit.id, wasteReads(31));

      assert.equal((await visitData(visit.id)).elimination_weight, 31);
    });

    it('keeps a value a person entered', async () => {
      const visit = await insertLitterboxEvent(ctx.db, { pet_id: jazz });
      await edit(visit.id, setWaste(25));
      await recordAnswer(ctx.db, visit.id, wasteReads(31));

      assert.equal((await visitData(visit.id)).elimination_weight, 25);
    });

    it('keeps the values of a visit a person changed before changes were kept', async () => {
      const visit = await insertLitterboxEvent(ctx.db, {
        pet_id: jazz,
        attributed_by: 'manual',
        device_id: deviceId,
        elimination_weight: 25,
      });
      await recordAnswer(ctx.db, visit.id, wasteReads(31));

      assert.equal((await visitData(visit.id)).elimination_weight, 25);
    });

    it('takes a value beside the one a person entered', async () => {
      const visit = await insertLitterboxEvent(ctx.db, { pet_id: jazz });
      await edit(visit.id, setWaste(25));
      await recordAnswer(ctx.db, visit.id, {
        source: 'server',
        analyzer: 'mock-analyzer',
        result: { changes: { data: { elimination_type: 'defecation' } } },
      });

      assert.equal((await visitData(visit.id)).elimination_type, 'defecation');
    });

    it('judges straining by the waste a person entered', async () => {
      const visit = await insertLitterboxEvent(ctx.db, { pet_id: jazz });
      await edit(visit.id, setWaste(2));
      await recordAnswer(ctx.db, visit.id, {
        source: 'server',
        analyzer: 'mock-analyzer',
        result: { changes: { data: { elimination_type: 'urination' } } },
      });

      assert.equal((await visitData(visit.id)).straining, true);
    });

    it('keeps the answer it did not act on', async () => {
      const visit = await insertLitterboxEvent(ctx.db, { pet_id: jazz });
      await edit(visit.id, setWaste(25));
      await recordAnswer(ctx.db, visit.id, wasteReads(31));

      const last = (await loadHistory(ctx.db, visit.id)).at(-1);
      assert.equal(last?.result.waste_weight_g, 31);
    });

    it('leaves the values of a visit a person reviewed', async () => {
      const visit = await insertLitterboxEvent(ctx.db, {
        pet_id: jazz,
        human_reviewed: true,
      });
      const reviewed = await visitData(visit.id);
      await recordAnswer(ctx.db, visit.id, wasteReads(31));

      assert.deepEqual(await visitData(visit.id), reviewed);
    });

    it('fills in an amount that was missing when a person reviewed the meal', async () => {
      const meal = await insertFoodIntakeEvent(ctx.db, {
        pet_id: jazz,
        food_type: 'wet',
        human_reviewed: true,
      });
      await recordAnswer(ctx.db, meal.id, {
        source: 'device',
        analyzer: 'mock-feeder 1.0',
        result: { changes: { data: { amount: 18 } } },
      });

      const { data } = await ctx.db
        .selectFrom('event')
        .select('data')
        .where('id', '=', meal.id)
        .executeTakeFirstOrThrow();
      assert.equal(data.type === 'food_intake' && data.amount, 18);
    });

    const isListed = async (parentId: number) => {
      const rows = await ctx.db
        .selectFrom('event')
        .select('type')
        .where('parent_event_id', '=', parentId)
        .execute();
      return rows.length > 0;
    };

    it('hides the cat weight reported for a deleted visit', async () => {
      const visit = await insertLitterboxEvent(ctx.db, { pet_id: jazz });
      await ctx.db.transaction().execute((trx) => deleteEvent(trx, visit.id));
      await recordAnswer(ctx.db, visit.id, {
        source: 'server',
        analyzer: 'mock-analyzer',
        result: { changes: { cat_weight: { grams: 4200, reviewed: false } } },
      });

      assert.equal(await isListed(visit.id), false);
    });

    it('hides the water in a deleted meal', async () => {
      const meal = await insertFoodIntakeEvent(ctx.db, {
        pet_id: jazz,
        food_type: 'wet',
        amount: 30,
      });
      await ctx.db.transaction().execute((trx) => deleteEvent(trx, meal.id));
      await recordAnswer(ctx.db, meal.id, {
        source: 'device',
        analyzer: 'mock-feeder 1.0',
        result: { changes: { data: { nutrients: { moisture_ml: 24 } } } },
      });

      assert.equal(await isListed(meal.id), false);
    });

    it('settles a deleted visit without bringing it back', async () => {
      const visit = await insertLitterboxEvent(ctx.db, { pet_id: jazz });
      await ctx.db.transaction().execute((trx) => deleteEvent(trx, visit.id));
      await recordAnswer(ctx.db, visit.id, wasteReads(31));

      assert.equal((await visitData(visit.id)).elimination_weight, 31);
      const listed = await ctx.db
        .selectFrom('event')
        .select('id')
        .where('id', '=', visit.id)
        .execute();
      assert.deepEqual(listed, []);
    });
  });
});
