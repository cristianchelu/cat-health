import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import type {
  GetEventDTO,
  GetEventsResponseDTO,
  GetFirstEventResponseDTO,
} from 'shared';

import {
  insertDevice,
  insertLitterboxEvent,
  insertPet,
  insertProviderAccount,
} from '../helpers/fixtures.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

type VisitSeed = Parameters<typeof insertLitterboxEvent>[1];

describe('events needing attention', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let jazz: number;
  let luna: number;
  let deviceId: number;

  before(async () => {
    ctx = await createTestDb();
    app = await createTestApp(ctx);
    jazz = (await insertPet(ctx.db, { name: 'Jazz' })).id;
    luna = (await insertPet(ctx.db, { name: 'Luna' })).id;
    const account = await insertProviderAccount(ctx.db);
    deviceId = (await insertDevice(ctx.db, { provider_account_id: account.id }))
      .id;
  });

  beforeEach(() => ctx.db.deleteFrom('event_record').execute());

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
  });

  const visit = async (seed: VisitSeed) =>
    (await insertLitterboxEvent(ctx.db, { device_id: deviceId, ...seed })).id;

  const list = async (query: string) => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/events?${query}`,
    });
    assert.equal(res.statusCode, 200);
    return res.json<GetEventsResponseDTO>();
  };
  const listed = async (query: string) =>
    (await list(query)).data.map(({ id }) => id).sort((a, b) => a - b);

  const patch = async (id: number, payload: object) => {
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/events/${id}`,
      payload,
    });
    assert.equal(res.statusCode, 200);
    return res.json<GetEventDTO>();
  };

  it("lists a pet's unconfirmed guesses and what nobody has named", async () => {
    const guessed = await visit({ pet_id: luna, attributed_by: 'weight' });
    const unnamed = await visit({ pet_id: null });
    await visit({ pet_id: jazz, attributed_by: 'weight' });
    await visit({ pet_id: luna, attributed_by: 'microchip' });
    await visit({ pet_id: luna, attributed_by: 'manual' });
    await visit({
      pet_id: luna,
      attributed_by: 'weight',
      human_reviewed: true,
    });

    assert.deepEqual(await listed(`pet_id=${luna}&needs_attention=true`), [
      guessed,
      unnamed,
    ]);
  });

  it('leaves out what a person entered without a device', async () => {
    await insertLitterboxEvent(ctx.db, { pet_id: null, device_id: null });

    assert.deepEqual(await listed('needs_attention=true'), []);
  });

  it('says why each event is there, and lists exactly those with a reason', async () => {
    const seeds: VisitSeed[] = [
      { pet_id: null },
      { pet_id: null, human_reviewed: true },
      { pet_id: luna },
      { pet_id: luna, attributed_by: 'weight' },
      { pet_id: luna, attributed_by: 'recognizer' },
      { pet_id: luna, attributed_by: 'weight', human_reviewed: true },
      { pet_id: luna, attributed_by: 'microchip' },
      { pet_id: luna, attributed_by: 'manual' },
    ];
    for (const seed of seeds) await visit(seed);

    const all = await list('limit=100');
    const reasons = new Map(all.data.map((e) => [e.id, e.attention]));
    assert.deepEqual(
      [...reasons].sort(([a], [b]) => a - b).map(([, why]) => why),
      [
        ['pet_unknown'],
        [],
        [],
        ['pet_unconfirmed'],
        ['pet_unconfirmed'],
        [],
        [],
        [],
      ],
    );
    const withReason = [...reasons].filter(([, why]) => why.length > 0);
    const without = [...reasons].filter(([, why]) => why.length === 0);
    const ids = (entries: typeof withReason) =>
      entries.map(([id]) => id).sort((a, b) => a - b);
    assert.deepEqual(await listed('needs_attention=true'), ids(withReason));
    assert.deepEqual(await listed('needs_attention=false'), ids(without));
  });

  it('is settled by confirming the guessed pet, without reviewing the rest', async () => {
    const id = await visit({ pet_id: luna, attributed_by: 'weight' });

    const confirmed = await patch(id, { pet_id: luna, caused_by: 'pet' });

    assert.equal(confirmed.pet_id, luna);
    assert.deepEqual(confirmed.attention, []);
    assert.equal(confirmed.human_reviewed, false);
    assert.deepEqual(await listed('needs_attention=true'), []);
  });

  it('is settled by a person who cannot tell either', async () => {
    const id = await visit({ pet_id: null });

    const answered = await patch(id, { pet_id: null, caused_by: 'unknown' });

    assert.deepEqual(answered.attention, []);
    assert.equal(answered.human_reviewed, false);
    assert.deepEqual(await listed('needs_attention=true'), []);
  });

  it('still asks about a posted event that names nobody', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/events',
      payload: {
        parent_event_id: null,
        pet_id: null,
        device_id: deviceId,
        human_reviewed: false,
        data: { type: 'water_intake', amount: 12, duration: 20 },
      },
    });
    assert.equal(res.statusCode, 200);

    assert.deepEqual(res.json<GetEventDTO>().attention, ['pet_unknown']);
  });

  describe('the first match', () => {
    const first = async (query: string) => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/events/first?${query}`,
      });
      assert.equal(res.statusCode, 200);
      return res.json<GetFirstEventResponseDTO>().timestamp;
    };
    const at = (iso: string, attributed_by?: VisitSeed['attributed_by']) =>
      visit({ pet_id: luna, timestamp: new Date(iso), attributed_by });

    it('is the oldest after a moment when asked oldest first', async () => {
      await at('2026-11-01T08:00:00Z');
      await at('2026-11-05T08:00:00Z');
      await at('2026-11-09T08:00:00Z');

      assert.equal(
        await first(`pet_id=${luna}&startTime=2026-11-02T00:00:00Z&order=asc`),
        '2026-11-05T08:00:00.000Z',
      );
    });

    it('is the newest before a moment when asked newest first', async () => {
      await at('2026-11-01T08:00:00Z');
      await at('2026-11-05T08:00:00Z');
      await at('2026-11-09T08:00:00Z');

      assert.equal(
        await first(`pet_id=${luna}&endTime=2026-11-08T00:00:00Z&order=desc`),
        '2026-11-05T08:00:00.000Z',
      );
    });

    it('passes over what needs nobody', async () => {
      await at('2026-11-01T08:00:00Z', 'weight');
      await at('2026-11-05T08:00:00Z', 'manual');

      assert.equal(
        await first(`pet_id=${luna}&needs_attention=true&order=desc`),
        '2026-11-01T08:00:00.000Z',
      );
    });

    it('is null when nothing matches', async () => {
      await at('2026-11-01T08:00:00Z', 'manual');

      assert.equal(
        await first(`pet_id=${luna}&needs_attention=true&order=desc`),
        null,
      );
    });
  });
});
