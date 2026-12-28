import assert from 'node:assert/strict';
import {
  after,
  afterEach,
  before,
  beforeEach,
  describe,
  it,
  mock,
} from 'node:test';
import type { FastifyInstance } from 'fastify';

import { composeControlSurface } from '../../src/services/devices/control/composeControlSurface.ts';
import { DeviceControl } from '../../src/services/devices/control/DeviceControl.ts';
import type {
  Acceptance,
  ControlSurface,
} from '../../src/services/devices/control/types.ts';
import { EventBus } from '../../src/services/devices/EventBus.ts';
import { recordVisitWeight } from '../../src/services/litterbox/visitWeight.ts';
import { RosterReconciler } from '../../src/services/roster/RosterReconciler.ts';
import { RosterSync } from '../../src/services/roster/RosterSync.ts';
import {
  createStubAccountManager,
  createStubDeviceController,
} from '../helpers/accountManagerDoubles.ts';
import {
  insertDevice,
  insertLitterboxEvent,
  insertPet,
  insertProviderAccount,
  insertWeightMeasurementEvent,
} from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const DEBOUNCE_MS = 2_000;
const MINUTE_MS = 60_000;

interface Box {
  id: number;
  slot: number | null;
  /** Takes writes and keeps its old weight, as for a slot it does not have. */
  deaf: boolean;
  attempts: number;
}

/** A litterbox with one cat slot that stores what it is sent. */
const boxSurface = (box: Box): ControlSurface =>
  composeControlSurface<number | null, Box>({
    state: () => box,
    roster: {
      read: async () => ({
        remotePets: [{ id: '1', name: 'Tigger' }],
        facets: {
          weight: {
            descriptor: { facet: 'weight', match_tolerance: 0.1 },
            observed: new Map([['1', box.slot]]),
          },
        },
      }),
      encode: ({ value }) => [value],
    },
    channel: {
      submit: async (grams): Promise<Acceptance<never>> => {
        box.attempts += 1;
        if (box.deaf) return { status: 'failed', reason: 'timeout' };
        box.slot = grams;
        return { status: 'applied' };
      },
    },
  });

describe('pet sync', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let accountId: number;
  let mitzi: number;
  let sync: RosterSync;
  let reconciler: RosterReconciler;
  const eventBus = new EventBus();
  const boxes = new Map<number, Box>();

  const addBox = async (fields: Partial<Box> = {}): Promise<Box> => {
    const device = await insertDevice(ctx.db, {
      provider_account_id: accountId,
      external_id: `box-${boxes.size}`,
      name: 'Litterbox',
      type: 'litterbox',
    });
    const box: Box = {
      id: device.id,
      slot: 3900,
      deaf: false,
      attempts: 0,
      ...fields,
    };
    boxes.set(device.id, box);
    return box;
  };

  const link = async (box: Box) => {
    await ctx.db
      .insertInto('device_pet_link')
      .values({ device_id: box.id, external_pet_id: '1', pet_id: mitzi })
      .execute();
  };

  /** Moves the clock and waits for whatever pass that starts to end. */
  const advance = async (ms: number) => {
    mock.timers.tick(ms);
    for (let i = 0; i < 50; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };

  before(async () => {
    ctx = await createTestDb();
    accountId = (await insertProviderAccount(ctx.db, { name: 'Boxes' })).id;
    mitzi = (await insertPet(ctx.db, { name: 'Mitzi' })).id;
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: mitzi,
      weight: 4300,
      timestamp: new Date(Date.now() - 5 * 3_600_000),
    });
    const integrationManager = createTestIntegrationManager(ctx.db, {
      accountManagers: new Map([
        [
          accountId,
          createStubAccountManager({
            accountId,
            instantiateDeviceController: (row) =>
              createStubDeviceController(row, {
                controls: () => {
                  const box = boxes.get(row.id);
                  return box && boxSurface(box);
                },
              }),
          }),
        ],
      ]),
    });
    const deviceControl = new DeviceControl({ context: integrationManager });
    reconciler = new RosterReconciler({
      db: ctx.db,
      control: deviceControl,
      context: integrationManager,
    });
    app = await createTestApp(ctx, {
      integrationManager,
      deviceControl,
      rosterReconciler: reconciler,
      eventBus,
    });
  });

  beforeEach(() => {
    mock.timers.enable({
      apis: ['setTimeout', 'setInterval', 'Date'],
      now: Date.now(),
    });
    mock.method(console, 'log', () => {});
    mock.method(console, 'warn', () => {});
    sync = new RosterSync({ db: ctx.db, eventBus, reconciler });
    sync.start();
  });

  afterEach(async () => {
    await sync.stop();
    mock.timers.reset();
    mock.restoreAll();
    await ctx.db.deleteFrom('device_pet_link').execute();
  });

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
  });

  it('sends the record’s weight shortly after a link is saved', async () => {
    const box = await addBox();

    const res = await app.inject({
      method: 'PUT',
      url: `/api/devices/${box.id}/pet-links`,
      payload: [{ external_pet_id: '1', pet_id: mitzi }],
    });
    assert.equal(res.statusCode, 200);
    await advance(DEBOUNCE_MS);

    assert.equal(box.slot, 4300);
  });

  it('repairs a weight the box mislearned once the visit is recorded', async () => {
    const box = await addBox({ slot: 6340 });
    await link(box);

    eventBus.publish('device.event', {});
    await advance(DEBOUNCE_MS);

    assert.equal(box.slot, 4300);
  });

  it('finds a weight that drifted with no event within a minute', async () => {
    const box = await addBox();
    await link(box);

    await advance(MINUTE_MS);

    assert.equal(box.slot, 4300);
  });

  it('repairs the same wrong weight every time it comes back', async () => {
    const box = await addBox();
    await link(box);

    for (let i = 0; i < 3; i += 1) {
      box.slot = 6340;
      await advance(MINUTE_MS);
      assert.equal(box.slot, 4300);
    }
  });

  describe('once a person says whose an unrecognised visit was', () => {
    const settle = async (box: Box, hoursAgo: number) => {
      const timestamp = new Date(Date.now() - hoursAgo * 3_600_000);
      const visit = await insertLitterboxEvent(ctx.db, {
        pet_id: null,
        device_id: box.id,
        timestamp,
      });
      await recordVisitWeight(
        ctx.db,
        { deviceId: box.id, timestamp },
        visit.id,
        5300,
      );
      const res = await app.inject({
        method: 'PATCH',
        url: `/api/events/${visit.id}`,
        payload: { pet_id: mitzi },
      });
      assert.equal(res.statusCode, 200);
      await advance(DEBOUNCE_MS);
    };

    afterEach(async () => {
      await ctx.db
        .deleteFrom('event_record')
        .where('device_id', 'is not', null)
        .execute();
    });

    it('sends what the cat weighed, however far from before', async () => {
      const box = await addBox({ slot: 4300 });
      await link(box);

      await settle(box, 1);

      assert.equal(box.slot, 5300);
    });

    it('sends nothing when the cat was weighed since', async () => {
      const box = await addBox({ slot: 4300 });
      await link(box);

      await settle(box, 24);

      assert.equal(box.attempts, 0);
      assert.equal(box.slot, 4300);
    });
  });

  it('sends nothing to a device already in step', async () => {
    const box = await addBox({ slot: 4300 });
    await link(box);

    await advance(MINUTE_MS);

    assert.equal(box.attempts, 0);
  });

  it('leaves a device with no links alone', async () => {
    const box = await addBox();

    await advance(MINUTE_MS);

    assert.equal(box.attempts, 0);
  });

  it('leaves a linked device alone when its account is switched off here', async () => {
    const box = await addBox();
    await link(box);
    await sync.stop();
    sync = new RosterSync({
      db: ctx.db,
      eventBus,
      reconciler,
      accountOverrides: { [accountId]: { pet_sync: false } },
    });
    sync.start();

    await advance(MINUTE_MS);

    assert.equal(box.attempts, 0);
  });

  it('still syncs an account whose override only changes its config', async () => {
    const box = await addBox();
    await link(box);
    await sync.stop();
    sync = new RosterSync({
      db: ctx.db,
      eventBus,
      reconciler,
      accountOverrides: { [accountId]: { config: { client_id: 'dev' } } },
    });
    sync.start();

    await advance(MINUTE_MS);

    assert.equal(box.slot, 4300);
  });

  it('tries a write that did not take again a minute later', async () => {
    const box = await addBox({ deaf: true });
    await link(box);
    await advance(MINUTE_MS);
    assert.equal(box.slot, 3900);

    box.deaf = false;
    await advance(MINUTE_MS);

    assert.equal(box.slot, 4300);
  });

  it('keeps syncing the other devices while one fails', async () => {
    const deaf = await addBox({ deaf: true });
    const box = await addBox();
    await link(deaf);
    await link(box);

    await advance(MINUTE_MS);

    assert.equal(box.slot, 4300);
  });

  it('writes nothing after it is stopped', async () => {
    const box = await addBox();
    await link(box);

    await sync.stop();
    eventBus.publish('record.changed', {});
    await advance(MINUTE_MS);

    assert.equal(box.attempts, 0);
  });
});
