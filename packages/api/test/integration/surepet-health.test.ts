import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { afterEach, describe, it, mock } from 'node:test';

import { ProductId } from 'shared';

import { SurePetAccountManager } from '../../src/services/devices/providers/surepet/SurePetAccountManager.ts';
import {
  SUREPET_DEVICE_STATE_POLL_INTERVAL_MS,
  SUREPET_TIMELINE_POLL_INTERVAL_MS,
} from '../../src/services/devices/providers/surepet/constants.ts';
import { ProviderPermanentError } from '../../src/services/devices/providerFailure.ts';
import { SurePetResponseShapeError } from '../../src/services/devices/providers/surepet/responseChecks.ts';
import { insertDevice, insertProviderAccount } from '../helpers/fixtures.ts';
import {
  mockSurePetCloud,
  SUREPET_HOUSEHOLD_ID,
  SUREPET_STORED_TOKEN,
  type SurePetCloudMode,
} from '../helpers/surePetCloud.ts';
import { testAccountDeps } from '../helpers/accountDeps.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

/** What a failing poll or walk logs when it does not report the account. */
const POLL_OUTCOME = new RegExp(
  [
    'SurePet feeder state refresh failed',
    'Failed to refresh SurePet feeder state',
    'SurePet timeline fetch failed',
    'SurePet feeding timeline backfill failed',
  ].join('|'),
);

describe('SurePet account health', () => {
  const contexts: TestDbContext[] = [];
  const managers: SurePetAccountManager[] = [];

  afterEach(async () => {
    while (managers.length) await managers.pop()?.shutdown();
    mock.timers.reset();
    mock.restoreAll();
    while (contexts.length) {
      const ctx = contexts.pop();
      if (ctx) await destroyTestDb(ctx);
    }
  });

  /**
   * Starts a manager against a healthy cloud. `tick` fires one of its poll
   * intervals, the state poll by default; `register` hands it a second feeder.
   */
  const start = async () => {
    const ctx = await createTestDb();
    contexts.push(ctx);
    const account = await insertProviderAccount(ctx.db, {
      provider: 'surepet',
      config: { email: 'you@example.com', password: 'pw' },
      runtime_state: {
        device_id: 'install',
        household_id: SUREPET_HOUSEHOLD_ID,
        token: SUREPET_STORED_TOKEN,
        sync: {
          last_timeline_since_id: 0,
          feeding_timeline_backfill_done: true,
        },
      },
    });
    await insertDevice(ctx.db, {
      provider_account_id: account.id,
      external_id: '50002',
      type: 'feeder',
      config: {
        product_id: ProductId.FEEDER_CONNECT,
        household_id: SUREPET_HOUSEHOLD_ID,
      },
    });

    const failures: unknown[] = [];
    let outcomes = 0;
    const record = (message: unknown) => {
      if (POLL_OUTCOME.test(String(message))) outcomes += 1;
    };
    const cloud = mockSurePetCloud({ mode: 'up' });
    mock.timers.enable({ apis: ['setInterval'] });

    const manager = new SurePetAccountManager(
      account,
      testAccountDeps(ctx, {
        health: {
          fail: (error) => {
            failures.push(error);
            outcomes += 1;
          },
        },
        logger: { ...console, log: () => {}, warn: record, error: record },
      }),
    );
    managers.push(manager);
    await manager.initialize();

    const untilOutcome = async (before: number) => {
      while (outcomes === before) await nextTurn();
    };
    const tick = async (
      mode: SurePetCloudMode,
      interval = SUREPET_DEVICE_STATE_POLL_INTERVAL_MS,
    ) => {
      cloud.mode = mode;
      const before = outcomes;
      mock.timers.tick(interval);
      await untilOutcome(before);
    };
    const register = async (mode: SurePetCloudMode) => {
      cloud.mode = mode;
      const before = outcomes;
      const feeder = await insertDevice(ctx.db, {
        provider_account_id: account.id,
        external_id: '50003',
        type: 'feeder',
        config: {
          product_id: ProductId.FEEDER_CONNECT,
          household_id: SUREPET_HOUSEHOLD_ID,
        },
      });
      await manager.onDeviceRegistered(feeder);
      await untilOutcome(before);
    };
    return { tick, register, failures };
  };

  it('does not report the account after one unreachable tick', async () => {
    const { tick, failures } = await start();

    await tick('down');

    assert.equal(failures.length, 0);
  });

  it('reports the account after two unreachable ticks in a row', async () => {
    const { tick, failures } = await start();

    await tick('down');
    await tick('down');

    assert.equal(failures.length, 1);
  });

  it('starts counting again after a tick that reaches the cloud', async () => {
    const { tick, failures } = await start();

    await tick('down');
    await tick('refuses-feeder');
    await tick('down');

    assert.equal(failures.length, 0);
  });

  it('does not count a feeder that fails on its own', async () => {
    const { tick, failures } = await start();

    await tick('refuses-feeder');
    await tick('refuses-feeder');

    assert.equal(failures.length, 0);
  });

  it('reports a feeder reply of an unexpected shape at once', async () => {
    const { tick, failures } = await start();

    await tick('reshaped-feeder');

    assert.equal(failures.length, 1);
    assert.ok(failures[0] instanceof SurePetResponseShapeError);
  });

  it('reports a timeline reply of an unexpected shape from the sync', async () => {
    const { tick, failures } = await start();

    await tick('reshaped-timeline', SUREPET_TIMELINE_POLL_INTERVAL_MS);

    assert.equal(failures.length, 1);
    assert.ok(failures[0] instanceof SurePetResponseShapeError);
  });

  it('reports a timeline reply of an unexpected shape from the walk', async () => {
    const { register, failures } = await start();

    // A newly registered feeder owes the walk again; no interval fires.
    await register('reshaped-timeline');

    assert.equal(failures.length, 1);
    assert.ok(failures[0] instanceof SurePetResponseShapeError);
  });

  it('reports a refused login at once, as permanent', async () => {
    const { tick, failures } = await start();

    await tick('refuses-login');

    assert.equal(failures.length, 1);
    assert.ok(failures[0] instanceof ProviderPermanentError);
  });
});
