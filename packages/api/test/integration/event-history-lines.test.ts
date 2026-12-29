import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import type { GetEventHistoryResponseDTO } from 'shared';

import type { VerdictResult } from '../../src/database/types/EventHistoryTable.ts';
import {
  type Answer,
  recordAnswer,
} from '../../src/services/history/changeEvent.ts';
import { insertLines } from '../../src/services/history/eventHistory.ts';
import {
  insertDevice,
  insertFood,
  insertFoodIntakeEvent,
  insertLitterboxEvent,
  insertPet,
  insertProviderAccount,
  insertWaterIntakeEvent,
} from '../helpers/fixtures.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const from = (
  source: Answer['source'],
  result: VerdictResult,
  analyzer = 'mock-analyzer',
): Answer => ({ source, analyzer, result });

describe('the lines of an event’s history', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let accountId: number;
  let deviceId: number;
  let jazz: number;
  let luna: number;

  before(async () => {
    ctx = await createTestDb();
    app = await createTestApp(ctx);
    accountId = (await insertProviderAccount(ctx.db)).id;
    deviceId = (
      await insertDevice(ctx.db, {
        provider_account_id: accountId,
        type: 'litterbox',
      })
    ).id;
    jazz = (await insertPet(ctx.db, { name: 'Jazz' })).id;
    luna = (await insertPet(ctx.db, { name: 'Luna' })).id;
  });

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
  });

  const send = async (
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    payload?: object,
  ) => {
    const res = await app.inject({
      method,
      url: `/api/events/${url}`,
      ...(payload ? { payload } : {}),
    });
    assert.equal(res.statusCode, 200, res.body);
    return res;
  };
  const historyOf = async (id: number) =>
    (await send('GET', `${id}/history`)).json<GetEventHistoryResponseDTO>();
  const linesOf = async (id: number) => (await historyOf(id)).lines;

  const cat = (id: number) => ({ pet_ids: [id], caused_by: 'pet' });
  const visit = () =>
    insertLitterboxEvent(ctx.db, {
      pet_id: jazz,
      attributed_by: 'weight',
      device_id: deviceId,
      elimination_type: 'urination',
    });

  it('start with the event as it came, though nothing has changed it', async () => {
    const food = await insertFood(ctx.db);
    const meal = await insertFoodIntakeEvent(ctx.db, {
      pet_id: jazz,
      attributed_by: 'microchip',
      device_id: deviceId,
      food_type: 'dry',
      amount: 21,
      food_id: food.id,
    });

    const { lines, undo_id, redo_id } = await historyOf(meal.id);

    assert.equal(lines.length, 1);
    assert.equal(lines[0]?.action, 'first');
    assert.equal(lines[0]?.source, 'device');
    assert.equal(lines[0]?.device_id, deviceId);
    assert.equal(lines[0]?.created_at, meal.recorded_at?.toISOString());
    assert.deepEqual(lines[0]?.said, {
      who: cat(jazz),
      food_g: 21,
      food_id: food.id,
    });
    assert.deepEqual([undo_id, redo_id], [null, null]);
  });

  it('leave a cat the weight gave out of what the device said', async () => {
    const { id } = await visit();

    const [first] = await linesOf(id);

    assert.equal(first?.said.who, undefined);
    assert.equal(first?.said.elimination_type, 'urination');
  });

  it('do not credit a device with a cat from before sources were kept', async () => {
    const seed = { pet_id: jazz, device_id: deviceId };
    const box = await insertLitterboxEvent(ctx.db, seed);
    const fountain = await insertWaterIntakeEvent(ctx.db, {
      ...seed,
      amount: 12,
    });
    const feeder = await insertFoodIntakeEvent(ctx.db, {
      ...seed,
      food_type: 'dry',
      amount: 21,
    });

    const cats = [];
    for (const { id } of [box, fountain, feeder]) {
      const [first] = await linesOf(id);
      cats.push(first.said.who);
    }

    // Only a feeder reads the chip.
    assert.deepEqual(cats, [undefined, undefined, cat(jazz)]);
  });

  it('count what a person had set before edits were kept as theirs', async () => {
    const { id } = await insertLitterboxEvent(ctx.db, {
      pet_id: jazz,
      attributed_by: 'manual',
      device_id: deviceId,
    });
    const asTheirs = async () => {
      const [{ source, device_id, created_at, said }] = await linesOf(id);
      assert.deepEqual(
        [source, device_id, created_at, said.who],
        ['person', null, null, cat(jazz)],
      );
    };

    await asTheirs();
    // Now the line is stored, not worked out.
    await send('PATCH', String(id), { pet_id: luna, caused_by: 'pet' });
    await asTheirs();
  });

  it('tell what a person had set after what the device said', async () => {
    const { id } = await insertLitterboxEvent(ctx.db, {
      pet_id: jazz,
      attributed_by: 'manual',
      device_id: deviceId,
    });
    await insertLines(ctx.db, id, [
      from('device', { elimination_type: 'defecation' }),
    ]);

    assert.deepEqual(
      (await linesOf(id)).map(({ source }) => source),
      ['device', 'person'],
    );
  });

  it('let a device’s own answer stand for how the event came', async () => {
    const { id } = await visit();
    await insertLines(ctx.db, id, [
      from('server', { candidates: [jazz], elimination_type: 'urination' }),
      from('device', { elimination_type: 'urination', waste_weight_g: -3 }),
    ]);
    await send('PATCH', String(id), { pet_id: luna, caused_by: 'pet' });

    const lines = await linesOf(id);

    assert.deepEqual(
      lines.map(({ action, source }) => [action, source]),
      [
        ['answer', 'device'],
        ['answer', 'server'],
        ['edit', 'person'],
      ],
    );
    assert.equal(lines[0]?.said.waste_g, 0);
  });

  it('say what an edit changed, and what was there before', async () => {
    const { id, data } = await visit();
    await send('PATCH', String(id), {
      pet_id: luna,
      caused_by: 'pet',
      data: { ...data, elimination_type: 'defecation' },
      note: 'Dug for a while.',
      human_reviewed: true,
    });

    const edit = (await linesOf(id)).at(-1);

    assert.deepEqual(edit?.said, {
      who: cat(luna),
      elimination_type: 'defecation',
      note: true,
    });
    assert.deepEqual(edit?.was, {
      who: cat(jazz),
      elimination_type: 'urination',
    });
  });

  it('say a visit became maintenance, with only what the save replaced', async () => {
    const { id } = await visit();
    await send('PATCH', String(id), {
      pet_id: null,
      caused_by: 'human',
      data: { type: 'litterbox_maintenance', maintenance_type: 'scoop' },
      human_reviewed: true,
    });

    const edit = (await linesOf(id)).at(-1);

    assert.deepEqual(edit?.said, {
      kind: 'litterbox_maintenance',
      who: { pet_ids: [], caused_by: 'human' },
    });
    assert.deepEqual(edit?.was, { kind: 'litterbox_use', who: cat(jazz) });
  });

  it('say when a meal’s food was taken off it', async () => {
    const food = await insertFood(ctx.db);
    const { id, data } = await insertFoodIntakeEvent(ctx.db, {
      pet_id: jazz,
      attributed_by: 'microchip',
      device_id: deviceId,
      food_type: 'dry',
      amount: 21,
      food_id: food.id,
    });
    await send('PATCH', String(id), { data: { ...data, food_id: null } });

    const edit = (await linesOf(id)).at(-1);

    assert.equal(edit?.said.food_id, null);
    assert.equal(edit?.was.food_id, food.id);
  });

  it('say an event was reviewed when a save did nothing else', async () => {
    const { id } = await visit();
    await send('PATCH', String(id), { human_reviewed: true });

    const edit = (await linesOf(id)).at(-1);

    assert.deepEqual([edit?.said, edit?.was], [{ reviewed: true }, {}]);
  });

  it('name the cat a person confirmed, with nothing it replaced', async () => {
    const { id } = await visit();
    await send('PATCH', String(id), { pet_id: jazz, caused_by: 'pet' });

    const edit = (await linesOf(id)).at(-1);

    assert.deepEqual([edit?.said, edit?.was], [{ who: cat(jazz) }, {}]);
  });

  it('mark what an answer said that the event did not take', async () => {
    const { id } = await insertWaterIntakeEvent(ctx.db, {
      pet_id: jazz,
      attributed_by: 'microchip',
      device_id: deviceId,
      amount: 12,
    });
    await recordAnswer(
      ctx.db,
      id,
      from('recognizer', { candidates: [luna] }, 'mock/model'),
    );

    const answer = (await linesOf(id)).at(-1);

    assert.deepEqual(answer?.said, { who: cat(luna) });
    assert.deepEqual(answer?.unused, ['who']);
    assert.equal(answer?.model, 'mock/model');
  });

  it('take an answer as used once the event shows it after all', async () => {
    const { id } = await insertWaterIntakeEvent(ctx.db, {
      pet_id: jazz,
      attributed_by: 'recognizer',
      device_id: deviceId,
      amount: 12,
    });
    await send('PATCH', String(id), { pet_id: luna, caused_by: 'pet' });
    const { undo_id } = await historyOf(id);
    await recordAnswer(ctx.db, id, from('recognizer', { candidates: [jazz] }));
    const unused = async () =>
      (await linesOf(id)).find(({ action }) => action === 'answer')?.unused;
    assert.deepEqual(await unused(), ['who']);

    await send('POST', `${id}/undo`, { target_id: undo_id });

    assert.deepEqual(await unused(), []);
  });

  it('mark a type and a waste the event did not take, a gram of rounding aside', async () => {
    const { id } = await insertLitterboxEvent(ctx.db, {
      pet_id: jazz,
      attributed_by: 'weight',
      device_id: deviceId,
      elimination_type: 'urination',
      elimination_weight: 77,
    });
    await insertLines(ctx.db, id, [
      from('device', { elimination_type: 'defecation', waste_weight_g: 78 }),
      from('device', { elimination_type: 'urination', waste_weight_g: 79 }),
    ]);

    assert.deepEqual(
      (await linesOf(id)).map(({ unused }) => unused),
      [['elimination_type'], ['waste_g']],
    );
  });

  it('mark an answer that could not choose only where the event knows better', async () => {
    const unusedOn = async (petId: number | null, result: VerdictResult) => {
      const { id } = await insertLitterboxEvent(ctx.db, {
        pet_id: petId,
        attributed_by: petId === null ? undefined : 'weight',
        device_id: deviceId,
      });
      await insertLines(ctx.db, id, [from('recognizer', result)]);
      return (await linesOf(id)).find(({ action }) => action === 'answer')
        ?.unused;
    };
    const undecided = { candidates: [jazz, luna] };
    const empty = { candidates: [] };

    assert.deepEqual(await unusedOn(null, undecided), []);
    assert.deepEqual(await unusedOn(jazz, undecided), []);
    assert.deepEqual(await unusedOn(null, empty), []);
    assert.deepEqual(await unusedOn(jazz, empty), ['who']);
  });

  it('mark a cause the event does not have', async () => {
    const { id } = await insertLitterboxEvent(ctx.db, {
      pet_id: null,
      device_id: deviceId,
    });
    await insertLines(ctx.db, id, [from('recognizer', { caused_by: 'human' })]);

    const answer = (await linesOf(id)).at(-1);

    assert.deepEqual(answer?.unused, ['who']);
  });

  it('name the device that spoke, and no model where none was noted', async () => {
    const { id } = await visit();
    const camera = await insertDevice(ctx.db, {
      provider_account_id: accountId,
      external_id: 'mock-camera',
      type: 'camera',
    });
    await insertLines(ctx.db, id, [
      { ...from('camera', { candidates: [jazz] }), device_id: camera.id },
      from('recognizer', { candidates: [jazz] }, 'legacy'),
    ]);

    const lines = await linesOf(id);
    const of = (source: string) => lines.find((l) => l.source === source);

    assert.equal(of('camera')?.device_id, camera.id);
    assert.equal(of('recognizer')?.device_id, null);
    assert.equal(of('recognizer')?.model, null);
  });

  it('keep an answer the event took as taken after a person corrects it', async () => {
    const { id } = await insertLitterboxEvent(ctx.db, {
      pet_id: null,
      device_id: deviceId,
    });
    await recordAnswer(ctx.db, id, from('recognizer', { candidates: [luna] }));
    await send('PATCH', String(id), { pet_id: jazz, caused_by: 'pet' });

    const answer = (await linesOf(id)).find(
      ({ action }) => action === 'answer',
    );

    assert.deepEqual(answer?.unused, []);
  });

  it('give the reason a lookup had no answer', async () => {
    const { id } = await visit();
    await insertLines(ctx.db, id, [
      {
        action: 'failed',
        ...from('recognizer', {}),
        result: { reason: 'timeout' },
      },
    ]);

    const failed = (await linesOf(id)).at(-1);

    assert.deepEqual(
      [failed?.action, failed?.reason, failed?.said],
      ['failed', 'timeout', {}],
    );
  });

  it('show an undone save as undone, and not the undo itself', async () => {
    const { id } = await visit();
    await send('PATCH', String(id), { pet_id: luna, caused_by: 'pet' });
    const { undo_id } = await historyOf(id);
    await send('POST', `${id}/undo`, { target_id: undo_id });

    const { lines, redo_id } = await historyOf(id);

    assert.deepEqual(
      lines.map(({ action, undone }) => [action, undone]),
      [
        ['first', false],
        ['edit', true],
      ],
    );
    assert.equal(redo_id, undo_id);
  });

  it('end with the delete of a deleted event', async () => {
    const { id } = await visit();
    await send('DELETE', String(id));

    assert.equal((await linesOf(id)).at(-1)?.action, 'delete');
  });
});
