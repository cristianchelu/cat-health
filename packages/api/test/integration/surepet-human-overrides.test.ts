import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import type { FastifyInstance } from 'fastify';
import {
  ProductId,
  requireWithSchema,
  SurePetRuntimeStateSchema,
  type ProviderPetLink,
  type SurePetSyncConfig,
} from 'shared';

import type { Pet } from '../../src/database/types/PetTable.ts';
import type { IntegrationManager } from '../../src/services/devices/IntegrationManager.ts';
import type { SurePetTimelineEntry } from '../../src/services/devices/providers/surepet/types.ts';
import {
  insertDevice,
  insertPet,
  insertProviderAccount,
} from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const AWAITING_CONTRACT = {
  todo: 'ingest can overwrite what a person decided: which corrections it must keep is not decided yet',
};

const HOUSEHOLD_ID = 42;
const FEEDER_CLOUD_ID = 50002;
const SECOND_FEEDER_CLOUD_ID = 50003;
const TOKEN = `stored.${'x'.repeat(340)}`;
const FEEDER_CONFIG = {
  product_id: ProductId.FEEDER_CONNECT,
  household_id: HOUSEHOLD_ID,
};

interface CloudCat {
  remoteId: number;
  tagId: number;
}

const LUNA_CLOUD: CloudCat = { remoteId: 70002, tagId: 80002 };
const JAZZ_CLOUD: CloudCat = { remoteId: 70003, tagId: 80003 };

/** A `PET_HAS_EATEN` row as the household timeline returns it: 5 g from bowl 0. */
function mealEntry(
  id: number,
  cat: CloudCat,
  at: string,
): SurePetTimelineEntry {
  return {
    id,
    type: 22,
    data: '{"weight":{"food_type":[2,0],"target":[65,0]}}',
    created_at: at,
    pets: [{ id: cat.remoteId, tag_id: cat.tagId }],
    weights: [
      {
        id: id * 10,
        device_id: FEEDER_CLOUD_ID,
        tag_id: cat.tagId,
        context: 1,
        duration: 89,
        created_at: at,
        frames: [
          { index: 0, current_weight: 33, change: -5 },
          { index: 1, current_weight: 0, change: 0 },
        ],
      },
    ],
  };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * What the cloud answers. `latest` serves the first sync and the first page of
 * a full walk, `sinceCursor` an incremental poll; a `before_id` page is always
 * the end of the walk.
 */
interface CloudTimeline {
  latest: SurePetTimelineEntry[];
  sinceCursor: SurePetTimelineEntry[];
  walkEnds: number;
}

function serveCloud(timeline: CloudTimeline): void {
  mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.endsWith('/pet')) return json(200, { data: [] });
    if (!url.pathname.endsWith(`/timeline/household/${HOUSEHOLD_ID}`)) {
      return json(404, { error: 'not in this fixture' });
    }
    if (url.searchParams.has('before_id')) {
      timeline.walkEnds += 1;
      return json(200, { data: [] });
    }
    if (url.searchParams.has('since_id')) {
      return json(200, { data: timeline.sinceCursor });
    }
    return json(200, { data: timeline.latest });
  });
}

async function waitFor(
  what: string,
  predicate: () => Promise<boolean>,
): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!(await predicate())) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function linkFor(pet: Pet, cat: CloudCat): ProviderPetLink {
  return {
    external_pet_id: String(cat.remoteId),
    pet_id: pet.id,
    metadata: { tag_id: cat.tagId },
  };
}

describe('SurePet ingest against human decisions', () => {
  let ctx: TestDbContext;
  let integrationManager: IntegrationManager;
  let app: FastifyInstance;

  beforeEach(async () => {
    // The manager logs every fetch and every failure it swallows.
    mock.method(console, 'log', () => {});
    mock.method(console, 'warn', () => {});
    mock.method(console, 'error', () => {});
    ctx = await createTestDb();
    integrationManager = createTestIntegrationManager(ctx.db);
    app = await createTestApp(ctx, { integrationManager });
  });

  afterEach(async () => {
    await integrationManager.shutdown();
    await app.close();
    await destroyTestDb(ctx);
    mock.restoreAll();
  });

  const household = async (options: {
    links: (pets: { luna: Pet; jazz: Pet }) => ProviderPetLink[];
    sync: SurePetSyncConfig;
    timeline: Omit<CloudTimeline, 'walkEnds'>;
  }) => {
    const luna = await insertPet(ctx.db, { name: 'Luna' });
    const jazz = await insertPet(ctx.db, { name: 'Jazz' });
    const credentials = { email: 'cat@example.com', password: 'pw' };
    const account = await insertProviderAccount(ctx.db, {
      provider: 'surepet',
      name: 'Casa',
      config: { ...credentials, pet_links: options.links({ luna, jazz }) },
      runtime_state: {
        device_id: 'install',
        token: TOKEN,
        household_id: HOUSEHOLD_ID,
        sync: options.sync,
      },
    });
    const feeder = await insertDevice(ctx.db, {
      provider_account_id: account.id,
      external_id: String(FEEDER_CLOUD_ID),
      type: 'feeder',
      config: FEEDER_CONFIG,
    });
    const timeline: CloudTimeline = { ...options.timeline, walkEnds: 0 };
    serveCloud(timeline);

    return {
      luna,
      jazz,
      account,
      timeline,
      /** A boot, or the account being saved: stop the manager and start a new one. */
      start: () => integrationManager.initializeAccount(account.id),
      linkTags: (links: ProviderPetLink[]) =>
        ctx.db
          .updateTable('provider_account')
          .set({ config: { ...credentials, pet_links: links } })
          .where('id', '=', account.id)
          .execute(),
      meals: () =>
        ctx.db
          .selectFrom('event')
          .select(['id', 'pet_id', 'caused_by', 'attributed_by'])
          .where('device_id', '=', feeder.id)
          .where('type', '=', 'food_intake')
          .where('parent_event_id', 'is', null)
          .orderBy('timestamp')
          .execute(),
      sync: async () => {
        const row = await ctx.db
          .selectFrom('provider_account')
          .select('runtime_state')
          .where('id', '=', account.id)
          .executeTakeFirstOrThrow();
        return requireWithSchema(
          SurePetRuntimeStateSchema,
          row.runtime_state,
          'SurePet runtime state',
        ).sync;
      },
    };
  };

  const patchEvent = async (eventId: number, payload: object) => {
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/events/${eventId}`,
      payload,
    });
    assert.equal(res.statusCode, 200, res.body);
  };

  describe('the startup pet-id pass', () => {
    it('names the other meals when a person has called one a refill', async () => {
      const h = await household({
        links: () => [],
        sync: { feeding_timeline_backfill_done: true },
        timeline: {
          latest: [
            mealEntry(101, LUNA_CLOUD, '2026-12-01T07:00:00Z'),
            mealEntry(102, JAZZ_CLOUD, '2026-12-01T08:00:00Z'),
          ],
          sinceCursor: [],
        },
      });
      await h.start();
      const [refill, meal] = await h.meals();
      assert.ok(refill && meal);
      await patchEvent(refill.id, { pet_id: null, caused_by: 'human' });

      await h.linkTags([
        linkFor(h.luna, LUNA_CLOUD),
        linkFor(h.jazz, JAZZ_CLOUD),
      ]);
      await h.start();

      const [refillAfter, mealAfter] = await h.meals();
      assert.equal(refillAfter?.caused_by, 'human');
      assert.equal(refillAfter?.pet_id, null);
      assert.equal(mealAfter?.pet_id, h.jazz.id);
    });

    it(
      'names the other meals when one names a pet that was deleted',
      AWAITING_CONTRACT,
      async () => {
        const h = await household({
          links: () => [],
          sync: { feeding_timeline_backfill_done: true },
          timeline: {
            latest: [
              mealEntry(101, JAZZ_CLOUD, '2026-12-01T07:00:00Z'),
              mealEntry(102, LUNA_CLOUD, '2026-12-01T08:00:00Z'),
            ],
            sinceCursor: [],
          },
        });
        await h.start();
        await h.linkTags([
          linkFor(h.luna, LUNA_CLOUD),
          linkFor(h.jazz, JAZZ_CLOUD),
        ]);
        const deleted = await app.inject({
          method: 'DELETE',
          url: `/api/pets/${h.jazz.id}`,
        });
        assert.equal(deleted.statusCode, 200);

        await h.start();

        const lunaMeal = (await h.meals()).at(-1);
        assert.equal(lunaMeal?.pet_id, h.luna.id);
      },
    );

    it(
      'keeps a meal a person sent back to unresolved unresolved',
      AWAITING_CONTRACT,
      async () => {
        const h = await household({
          links: ({ luna }) => [linkFor(luna, LUNA_CLOUD)],
          sync: { feeding_timeline_backfill_done: true },
          timeline: {
            latest: [mealEntry(101, LUNA_CLOUD, '2026-12-01T07:00:00Z')],
            sinceCursor: [],
          },
        });
        await h.start();
        const [meal] = await h.meals();
        assert.ok(meal);
        assert.equal(meal.pet_id, h.luna.id);
        // The edit form's "Unresolved", exactly as it sends it.
        await patchEvent(meal.id, {
          pet_id: null,
          caused_by: 'unknown',
          human_verified: true,
        });

        await h.start();

        const [after] = await h.meals();
        assert.equal(after?.pet_id, null);
        assert.equal(after?.caused_by, 'unknown');
      },
    );
  });

  describe('the feeding sync', () => {
    it(
      'stores the rest of the page, and moves its cursor, when one meal names a deleted pet',
      AWAITING_CONTRACT,
      async () => {
        const h = await household({
          links: ({ luna, jazz }) => [
            linkFor(luna, LUNA_CLOUD),
            linkFor(jazz, JAZZ_CLOUD),
          ],
          sync: {
            feeding_timeline_backfill_done: true,
            last_timeline_since_id: 100,
          },
          timeline: {
            latest: [],
            sinceCursor: [
              mealEntry(101, JAZZ_CLOUD, '2026-12-01T07:00:00Z'),
              mealEntry(102, LUNA_CLOUD, '2026-12-01T08:00:00Z'),
            ],
          },
        });
        const deleted = await app.inject({
          method: 'DELETE',
          url: `/api/pets/${h.jazz.id}`,
        });
        assert.equal(deleted.statusCode, 200);

        await h.start();

        const lunaMeals = (await h.meals()).filter(
          (meal) => meal.pet_id === h.luna.id,
        );
        assert.equal(lunaMeals.length, 1);
        assert.equal((await h.sync())?.last_timeline_since_id, 102);
      },
    );

    it(
      'does not bring back a meal a person deleted when the timeline is walked again',
      AWAITING_CONTRACT,
      async () => {
        const h = await household({
          links: ({ luna }) => [linkFor(luna, LUNA_CLOUD)],
          sync: {},
          timeline: {
            latest: [mealEntry(101, LUNA_CLOUD, '2026-12-01T07:00:00Z')],
            sinceCursor: [],
          },
        });
        await h.start();
        await waitFor('the first walk', async () => {
          const sync = await h.sync();
          return sync?.feeding_timeline_backfill_done === true;
        });
        const [meal] = await h.meals();
        assert.ok(meal);
        const deleted = await app.inject({
          method: 'DELETE',
          url: `/api/events/${meal.id}`,
        });
        assert.equal(deleted.statusCode, 200);

        // A second feeder owes the household walk again, from the top.
        const second = await insertDevice(ctx.db, {
          provider_account_id: h.account.id,
          external_id: String(SECOND_FEEDER_CLOUD_ID),
          type: 'feeder',
          config: FEEDER_CONFIG,
        });
        const walksBefore = h.timeline.walkEnds;
        const manager = integrationManager.getAccountManager(h.account.id);
        await manager?.onDeviceRegistered?.(second);
        await waitFor('the second walk', async () => {
          const sync = await h.sync();
          return (
            h.timeline.walkEnds > walksBefore &&
            sync?.feeding_timeline_backfill_done === true
          );
        });

        assert.deepEqual(await h.meals(), []);
      },
    );
  });
});
