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
  let deviceId: number;
  let jazz: number;
  let luna: number;

  before(async () => {
    ctx = await createTestDb();
    app = await createTestApp(ctx);
    const account = await insertProviderAccount(ctx.db);
    deviceId = (
      await insertDevice(ctx.db, {
        provider_account_id: account.id,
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
