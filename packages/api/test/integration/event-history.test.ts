import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { attributionColumns } from '../../src/domain/eventAttribution.ts';
import {
  loadHistory,
  recordVerdict,
  type HistoryInput,
} from '../../src/services/history/eventHistory.ts';
import { insertLitterboxEvent, insertPet } from '../helpers/fixtures.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const weightFits = (...candidates: number[]): HistoryInput => ({
  source: 'server',
  analyzer: 'weight-match',
  result: { candidates },
});
const cameraNames = (petId: number): HistoryInput => ({
  source: 'recognizer',
  analyzer: 'mock-model',
  result: { candidates: [petId] },
});

const cameraCannotTell: HistoryInput = {
  source: 'recognizer',
  analyzer: 'mock-model',
  result: { candidates: [], reply: 'unknown' },
};

describe('what sources say about an event', () => {
  let ctx: TestDbContext;
  let jazz: number;
  let luna: number;

  before(async () => {
    ctx = await createTestDb();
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

  it('keeps what was said before a re-analysis changed the answer', async () => {
    const visit = await insertLitterboxEvent(ctx.db, { pet_id: null });
    await recordVerdict(ctx.db, visit.id, weightFits(jazz));
    await recordVerdict(ctx.db, visit.id, weightFits(luna));

    const verdicts = await loadHistory(ctx.db, visit.id);
    assert.deepEqual(
      verdicts.map(({ result }) => result.candidates),
      [[jazz], [luna]],
    );
    assert.equal((await attributionOf(visit.id)).pet_id, luna);
  });

  it('stores nothing for a re-run that says the same', async () => {
    const visit = await insertLitterboxEvent(ctx.db, { pet_id: null });
    await recordVerdict(ctx.db, visit.id, weightFits(jazz));
    await recordVerdict(ctx.db, visit.id, weightFits(jazz));

    assert.equal((await loadHistory(ctx.db, visit.id)).length, 1);
  });

  it('refuses to change a stored verdict', async () => {
    const visit = await insertLitterboxEvent(ctx.db, { pet_id: null });
    await recordVerdict(ctx.db, visit.id, weightFits(jazz));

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
    await recordVerdict(ctx.db, visit.id, weightFits(jazz));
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
    await recordVerdict(ctx.db, visit.id, cameraNames(luna));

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

        await recordVerdict(ctx.db, visit.id, weightFits(luna));
        await recordVerdict(ctx.db, visit.id, cameraNames(luna));

        assert.deepEqual(await attributionOf(visit.id), answered);
      });
    }
  });

  it('does not bring a cat back when only the waste is reported', async () => {
    const visit = await insertLitterboxEvent(ctx.db, { pet_id: null });
    await recordVerdict(ctx.db, visit.id, weightFits(jazz));
    // The owner then marked it unresolved.
    await ctx.db
      .updateTable('event_record')
      .set(attributionColumns('unknown', null, null))
      .where('id', '=', visit.id)
      .execute();
    await recordVerdict(ctx.db, visit.id, {
      source: 'device',
      analyzer: 'wastesense',
      result: { elimination_type: 'urination' },
    });

    assert.equal((await attributionOf(visit.id)).pet_id, null);
  });

  it('keeps the cat one look named when a later look cannot tell', async () => {
    const visit = await insertLitterboxEvent(ctx.db, { pet_id: null });
    await recordVerdict(ctx.db, visit.id, cameraNames(jazz));
    await recordVerdict(ctx.db, visit.id, cameraCannotTell);

    assert.equal((await attributionOf(visit.id)).pet_id, jazz);
  });

  it("keeps a cloud's own pick when the camera cannot tell", async () => {
    const visit = await insertLitterboxEvent(ctx.db, {
      pet_id: jazz,
      attributed_by: 'recognizer',
    });
    await recordVerdict(ctx.db, visit.id, cameraCannotTell);

    assert.equal((await attributionOf(visit.id)).pet_id, jazz);
  });

  it('settles a visit whose verdict names a pet deleted since', async () => {
    const gone = (await insertPet(ctx.db, { name: 'Gone' })).id;
    const visit = await insertLitterboxEvent(ctx.db, { pet_id: null });
    await recordVerdict(ctx.db, visit.id, weightFits(jazz, gone));
    await ctx.db.deleteFrom('pet').where('id', '=', gone).execute();
    await recordVerdict(ctx.db, visit.id, cameraNames(gone));

    assert.equal((await attributionOf(visit.id)).pet_id, jazz);
  });
});
