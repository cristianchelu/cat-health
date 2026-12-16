import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import {
  PETLIBRO_PASSWORD_MAX_LENGTH,
  type DiscoveredDeviceDTO,
  type GetDeviceResponseDTO,
  type GetEventsResponseDTO,
} from 'shared';

import {
  FEEDER_SN,
  envelope,
  petLibroCloud,
  workRecordDay,
} from '../../src/services/devices/providers/petlibro/test/petLibroFixtures.ts';
import {
  REPLAY_FEEDER_SN,
  createPetLibroReplayCloud,
} from '../../src/services/devices/providers/petlibro/test/replayCloud.ts';
import { serveReplayCloud } from '../../src/services/devices/providers/petlibro/test/replayServer.ts';
import type { IntegrationManager } from '../../src/services/devices/IntegrationManager.ts';
import {
  insertDevice,
  insertFood,
  insertProviderAccount,
} from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const HOUR = 3_600_000;
const MINUTE = 60_000;

/**
 * Work records as the cloud files them: a request sees only those inside the
 * window it asks for, and `filed` can grow between polls.
 */
function workRecordsByWindow(filed: Array<Record<string, unknown>>) {
  return (body: Record<string, unknown>) => {
    const { startTime, endTime } = body;
    if (typeof startTime !== 'number' || typeof endTime !== 'number') {
      return envelope(null, 1);
    }
    return envelope([
      workRecordDay(
        filed.filter(
          ({ recordTime }) =>
            typeof recordTime === 'number' &&
            recordTime >= startTime &&
            recordTime <= endTime,
        ),
      ),
    ]);
  };
}

describe('PetLibro dispense ingest', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    mock.restoreAll();
    while (cleanups.length) await cleanups.pop()?.();
  });

  const setup = async (
    options: {
      token?: string;
      sn?: string;
      product?: string;
      gramsPerPortion?: number | null;
    } = {},
  ) => {
    const ctx: TestDbContext = await createTestDb();
    const food = await insertFood(ctx.db);
    const account = await insertProviderAccount(ctx.db, {
      provider: 'petlibro',
      name: 'PetLibro',
      config: { email: 'you@example.com', password: 'pw', region: 'US' },
      runtime_state: options.token ? { token: options.token } : {},
    });
    const device = await insertDevice(ctx.db, {
      provider_account_id: account.id,
      external_id: options.sn ?? FEEDER_SN,
      type: 'feeder',
      config: {
        product_name: options.product ?? 'Granary Smart Feeder',
        ...(options.gramsPerPortion === null
          ? {}
          : { grams_per_portion: options.gramsPerPortion ?? 12 }),
        food_compartments: [{ compartment: 'default', food_id: food.id }],
      },
    });

    const manager: IntegrationManager = createTestIntegrationManager(ctx.db);
    const app = await createTestApp(ctx, { integrationManager: manager });
    cleanups.push(async () => {
      await manager.shutdown();
      await app.close();
      await destroyTestDb(ctx);
    });

    /** The feeder's servings, oldest first, as the event list answers them. */
    const servings = async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/events?device_id=${device.id}&eventType=food_served`,
      });
      assert.equal(res.statusCode, 200);
      return res
        .json<GetEventsResponseDTO>()
        .data.toSorted((a, b) => a.timestamp.localeCompare(b.timestamp));
    };

    const deviceStatus = async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/devices/${device.id}`,
      });
      return res.json<GetDeviceResponseDTO>().status;
    };

    /** What the account's discovery offers, as the registration wizard asks. */
    const discovered = async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/devices/accounts/${account.id}/discover`,
      });
      assert.equal(res.statusCode, 200);
      return res.json<DiscoveredDeviceDTO[]>();
    };

    return { account, food, manager, servings, deviceStatus, discovered };
  };

  it('stores each release as food served, in grams, against the hopper food', async () => {
    const now = Date.now();
    const cloud = petLibroCloud({
      '/member/auth/login': () => envelope({ token: 'minted' }),
      '/device/device/realInfo': () => envelope({ online: true }),
      '/device/workRecord/list': workRecordsByWindow([
        { recordTime: now - HOUR, actualGrainNum: 2 },
        { recordTime: now - 26 * HOUR, actualGrainNum: 1 },
      ]),
    });
    mock.method(globalThis, 'fetch', cloud.fetchImpl);
    const { account, food, manager, servings } = await setup();

    await manager.initializeAccount(account.id);

    assert.deepEqual(
      (await servings()).map((event) => [
        Date.parse(event.timestamp),
        event.data,
        event.caused_by,
        event.pet_id,
      ]),
      [
        [
          now - 26 * HOUR,
          {
            type: 'food_served',
            food_type: 'dry',
            amount: 12,
            food_id: food.id,
          },
          'unknown',
          null,
        ],
        [
          now - HOUR,
          {
            type: 'food_served',
            food_type: 'dry',
            amount: 24,
            food_id: food.id,
          },
          'unknown',
          null,
        ],
      ],
    );
  });

  it('stores a release seen again after a restart once', async () => {
    const cloud = petLibroCloud({
      '/device/device/realInfo': () => envelope({ online: true }),
      '/device/workRecord/list': workRecordsByWindow([
        { recordTime: Date.now() - MINUTE, actualGrainNum: 1 },
      ]),
    });
    mock.method(globalThis, 'fetch', cloud.fetchImpl);
    const { account, manager, servings } = await setup({ token: 'stored' });

    await manager.initializeAccount(account.id);
    await manager.initializeAccount(account.id);

    assert.equal((await servings()).length, 1);
  });

  it('stores a release the cloud files after the poll that covered its time', async () => {
    const filed: Array<Record<string, unknown>> = [];
    const cloud = petLibroCloud({
      '/device/device/realInfo': () => envelope({ online: true }),
      '/device/workRecord/list': workRecordsByWindow(filed),
    });
    mock.method(globalThis, 'fetch', cloud.fetchImpl);
    const { account, manager, servings } = await setup({ token: 'stored' });
    const releasedAt = Date.now() - MINUTE;
    await manager.initializeAccount(account.id);

    filed.push({ recordTime: releasedAt, actualGrainNum: 1 });
    await manager.initializeAccount(account.id);

    assert.deepEqual(
      (await servings()).map((event) => Date.parse(event.timestamp)),
      [releasedAt],
    );
  });

  it("serves the cloud's portion ratio when the user has weighed none", async () => {
    const cloud = petLibroCloud({
      '/device/device/realInfo': () => envelope({ online: true }),
      '/data/data/realInfo': () => envelope({ portionToGramRatio: 11.5 }),
      '/device/workRecord/list': workRecordsByWindow([
        { recordTime: Date.now() - MINUTE, actualGrainNum: 2 },
      ]),
    });
    mock.method(globalThis, 'fetch', cloud.fetchImpl);
    const { account, manager, servings } = await setup({
      token: 'stored',
      gramsPerPortion: null,
    });

    await manager.initializeAccount(account.id);

    assert.deepEqual(
      (await servings()).map(
        (event) => event.data.type === 'food_served' && event.data.amount,
      ),
      [23],
    );
  });

  it('serves the nominal portion when neither the user nor the cloud weighed one', async () => {
    const cloud = petLibroCloud({
      '/device/device/realInfo': () => envelope({ online: true }),
      '/data/data/realInfo': () => envelope({}),
      '/device/workRecord/list': workRecordsByWindow([
        { recordTime: Date.now() - MINUTE, actualGrainNum: 2 },
      ]),
    });
    mock.method(globalThis, 'fetch', cloud.fetchImpl);
    const { account, manager, servings } = await setup({
      token: 'stored',
      gramsPerPortion: null,
    });

    await manager.initializeAccount(account.id);

    assert.deepEqual(
      (await servings()).map(
        (event) => event.data.type === 'food_served' && event.data.amount,
      ),
      [20],
    );
  });

  it("serves the user's weighed portion over the cloud's ratio", async () => {
    const cloud = petLibroCloud({
      '/device/device/realInfo': () => envelope({ online: true }),
      '/data/data/realInfo': () => envelope({ portionToGramRatio: 11.5 }),
      '/device/workRecord/list': workRecordsByWindow([
        { recordTime: Date.now() - MINUTE, actualGrainNum: 2 },
      ]),
    });
    mock.method(globalThis, 'fetch', cloud.fetchImpl);
    const { account, manager, servings } = await setup({ token: 'stored' });

    await manager.initializeAccount(account.id);

    assert.deepEqual(
      (await servings()).map(
        (event) => event.data.type === 'food_served' && event.data.amount,
      ),
      [24],
    );
  });

  it('stores no servings from the wet food feeder', async () => {
    const cloud = petLibroCloud({
      '/device/device/realInfo': () => envelope({ online: true }),
      '/device/workRecord/list': workRecordsByWindow([
        { recordTime: Date.now() - MINUTE, actualGrainNum: 1 },
      ]),
    });
    mock.method(globalThis, 'fetch', cloud.fetchImpl);
    const { account, manager, servings } = await setup({
      token: 'stored',
      product: 'Polar Wet Food Feeder',
    });

    await manager.initializeAccount(account.id);

    assert.equal(manager.getAccountHealth(account.id)?.state, 'ok');
    assert.deepEqual(await servings(), []);
  });

  it('reports the device online from its live state', async () => {
    const cloud = petLibroCloud({
      '/device/device/realInfo': () => envelope({ online: true }),
      '/device/workRecord/list': () => envelope([]),
    });
    mock.method(globalThis, 'fetch', cloud.fetchImpl);
    const { account, manager, deviceStatus } = await setup({ token: 'stored' });

    await manager.initializeAccount(account.id);

    assert.equal(await deviceStatus(), 'online');
  });

  it('stores the readable releases when one work record is not', async () => {
    const now = Date.now();
    const cloud = petLibroCloud({
      '/device/device/realInfo': () => envelope({ online: true }),
      '/device/workRecord/list': () =>
        envelope([
          workRecordDay([
            { recordTime: now - HOUR, actualGrainNum: 2 },
            { recordTime: String(now - 2 * HOUR), actualGrainNum: 1 },
          ]),
        ]),
    });
    mock.method(globalThis, 'fetch', cloud.fetchImpl);
    const { account, manager, servings } = await setup({ token: 'stored' });

    await manager.initializeAccount(account.id);

    assert.equal(manager.getAccountHealth(account.id)?.state, 'ok');
    assert.deepEqual(
      (await servings()).map((event) => Date.parse(event.timestamp)),
      [now - HOUR],
    );
  });

  it('marks the account unavailable when a reply has an unexpected shape', async () => {
    const cloud = createPetLibroReplayCloud();
    cloud.setReshaped(true);
    mock.method(globalThis, 'fetch', cloud.fetchImpl);
    const { account, manager, servings } = await setup({
      sn: REPLAY_FEEDER_SN,
    });

    await manager.initializeAccount(account.id);

    const health = manager.getAccountHealth(account.id);
    assert.equal(health?.state, 'unavailable');
    assert.match(health?.reason ?? '', /unexpected shape at \/data/);
    assert.equal((await servings()).length, 0);
  });

  it('stops the account when its token is revoked and the login refused', async () => {
    const cloud = createPetLibroReplayCloud();
    cloud.setRefusingLogin(true);
    mock.method(globalThis, 'fetch', cloud.fetchImpl);
    const { account, manager, servings } = await setup({
      token: 'stored',
      sn: REPLAY_FEEDER_SN,
    });

    await manager.initializeAccount(account.id);

    assert.equal(manager.getAccountHealth(account.id)?.state, 'failed');
    assert.equal((await servings()).length, 0);
  });

  it('stores the captured dispense and a scripted one as food served', async () => {
    const cloud = createPetLibroReplayCloud();
    mock.method(globalThis, 'fetch', cloud.fetchImpl);
    const { account, manager, servings } = await setup({
      sn: REPLAY_FEEDER_SN,
    });
    await manager.initializeAccount(account.id);

    cloud.dispense({ sn: REPLAY_FEEDER_SN, portions: 2 });
    await manager.initializeAccount(account.id);

    assert.deepEqual(
      (await servings()).map(
        (event) => event.data.type === 'food_served' && event.data.amount,
      ),
      [12, 24],
    );
  });

  it('reports a feeder offline while the cloud says so, and online after', async () => {
    const cloud = createPetLibroReplayCloud();
    mock.method(globalThis, 'fetch', cloud.fetchImpl);
    const { account, manager, deviceStatus } = await setup({
      sn: REPLAY_FEEDER_SN,
    });

    cloud.setOnline(REPLAY_FEEDER_SN, false);
    await manager.initializeAccount(account.id);
    const whileOffline = await deviceStatus();
    cloud.setOnline(REPLAY_FEEDER_SN, true);
    await manager.initializeAccount(account.id);

    assert.deepEqual(
      [whileOffline, await deviceStatus()],
      ['offline', 'online'],
    );
  });

  /** The replay cloud behind the dev server, with the account pointed at it. */
  const devServer = async () => {
    const cloud = createPetLibroReplayCloud();
    const server = await serveReplayCloud(cloud);
    const previous = process.env.PETLIBRO_API_BASE_URL;
    process.env.PETLIBRO_API_BASE_URL = server.url;
    cleanups.push(async () => {
      if (previous === undefined) delete process.env.PETLIBRO_API_BASE_URL;
      else process.env.PETLIBRO_API_BASE_URL = previous;
      await server.close();
    });
    return { cloud, server };
  };

  it('discovers the replayed devices through the dev server', async () => {
    const { cloud } = await devServer();
    const { account, manager, discovered } = await setup({
      sn: REPLAY_FEEDER_SN,
    });
    await manager.initializeAccount(account.id);

    assert.deepEqual(
      (await discovered()).map((device) => device.externalId),
      cloud.serials,
    );
  });

  it('stores a dispense scripted through the dev server', async () => {
    const { server } = await devServer();
    const { account, manager, servings } = await setup({
      sn: REPLAY_FEEDER_SN,
    });
    await manager.initializeAccount(account.id);

    server.control('dispense', new URLSearchParams({ portions: '3' }));
    await manager.initializeAccount(account.id);

    assert.deepEqual(
      (await servings()).map(
        (event) => event.data.type === 'food_served' && event.data.amount,
      ),
      [12, 36],
    );
  });
});

describe('PetLibro account config', () => {
  it('refuses a password the PetLibro login would reject for its length', async () => {
    const ctx = await createTestDb();
    const app = await createTestApp(ctx, {
      integrationManager: createTestIntegrationManager(ctx.db),
    });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/devices/accounts',
        payload: {
          provider: 'petlibro',
          name: 'PetLibro',
          config: {
            email: 'you@example.com',
            password: 'x'.repeat(PETLIBRO_PASSWORD_MAX_LENGTH + 1),
            region: 'US',
          },
        },
      });

      assert.equal(res.statusCode, 400);
    } finally {
      await app.close();
      await destroyTestDb(ctx);
    }
  });
});
