import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  DEVICE_SIGNAL_KEYS,
  type DiscoveredDeviceDTO,
  type GetDeviceResponseDTO,
} from 'shared';

import {
  FAKE_PETKIT_DEVICE_IDS,
  createPetKitFakeCloud,
  petKitControls,
  petKitPanel,
} from '../../src/services/devices/providers/petkit/test/fakeCloud.ts';
import { insertDevice, insertProviderAccount } from '../helpers/fixtures.ts';
import {
  ControlTimers,
  serveFakeClouds,
} from '../helpers/fakeCloud/fakeCloudServer.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
} from '../helpers/testDb.ts';

describe('PetKit through the fake cloud', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length) await cleanups.pop()?.();
  });

  /**
   * A PetKit account whose requests go to the fake over HTTP, mounted at
   * `/petkit` as the dev server mounts it, so the gateway the region lookup
   * hands back has to keep the prefix.
   */
  const setup = async () => {
    const cloud = createPetKitFakeCloud();
    const timers = new ControlTimers();
    const server = await serveFakeClouds(
      [
        {
          slug: 'petkit',
          cloud: {
            handle: cloud.handle,
            state: cloud.state,
            controls: petKitControls(cloud, timers),
            panel: petKitPanel(cloud),
          },
        },
      ],
      { timers },
    );
    const previous = process.env.PETKIT_API_BASE_URL;
    process.env.PETKIT_API_BASE_URL = `${server.url}/petkit`;
    cleanups.push(async () => {
      if (previous === undefined) delete process.env.PETKIT_API_BASE_URL;
      else process.env.PETKIT_API_BASE_URL = previous;
      await server.close();
    });

    const ctx = await createTestDb();
    const account = await insertProviderAccount(ctx.db, {
      provider: 'petkit',
      name: 'PetKit',
      config: { username: 'cat@example.com', password: 'pw' },
      runtime_state: {},
    });
    const manager = createTestIntegrationManager(ctx.db);
    const app = await createTestApp(ctx, { integrationManager: manager });
    cleanups.push(async () => {
      await manager.shutdown();
      await app.close();
      await destroyTestDb(ctx);
    });

    const register = (type: 't6' | 'd4h', deviceType: 'litterbox' | 'feeder') =>
      insertDevice(ctx.db, {
        provider_account_id: account.id,
        external_id: String(FAKE_PETKIT_DEVICE_IDS[type]),
        type: deviceType,
        config: { device_type: type },
      });

    const shown = async (deviceId: number) => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/devices/${deviceId}`,
      });
      return res.json<GetDeviceResponseDTO>();
    };
    const status = async (deviceId: number) => (await shown(deviceId)).status;

    const control = (action: string, params: Record<string, string>) =>
      server.control('petkit', action, new URLSearchParams(params));

    return { app, account, manager, register, shown, status, control };
  };

  it('offers the camera litter boxes and feeders, and lists the others as unsupported', async () => {
    const { app, account, manager } = await setup();
    await manager.initializeAccount(account.id);

    const res = await app.inject({
      method: 'GET',
      url: `/api/devices/accounts/${account.id}/discover`,
    });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(
      res
        .json<DiscoveredDeviceDTO[]>()
        .map((device) => [device.modelName, device.type, device.supported]),
      [
        ['PUROBOT MAX PRO', 'litterbox', true],
        ['PUROBOT ULTRA', 'litterbox', true],
        ['YUMSHARE SOLO', 'feeder', true],
        ['YUMSHARE DUAL-HOPPER', 'feeder', true],
        ['FRESH ELEMENT GEMINI', 'feeder', false],
        ['EVERSWEET 3 PRO UVC', 'water_fountain', false],
      ],
    );
  });

  it('reports registered devices online once their detail is read', async () => {
    const { account, manager, register, status } = await setup();
    const litter = await register('t6', 'litterbox');
    const feeder = await register('d4h', 'feeder');

    await manager.initializeAccount(account.id);

    assert.deepEqual(
      [await status(litter.id), await status(feeder.id)],
      ['online', 'online'],
    );
  });

  it("offers a camera feeder's live feed", async () => {
    const { account, manager, register, shown } = await setup();
    const feeder = await register('d4h', 'feeder');

    await manager.initializeAccount(account.id);

    assert.equal((await shown(feeder.id)).live_feed, true);
  });

  it('stops offering a device taken off the account', async () => {
    const { app, account, manager, control } = await setup();
    control('account', { id: String(FAKE_PETKIT_DEVICE_IDS.d4h), on: 'false' });
    await manager.initializeAccount(account.id);

    const res = await app.inject({
      method: 'GET',
      url: `/api/devices/accounts/${account.id}/discover`,
    });

    assert.equal(
      res
        .json<DiscoveredDeviceDTO[]>()
        .some((device) => device.modelName === 'YUMSHARE SOLO'),
      false,
    );
  });

  it("shows a feeder's hopper as low when the cloud says so", async () => {
    const { account, manager, register, shown, control } = await setup();
    const feeder = await register('d4h', 'feeder');
    control('state', { id: String(FAKE_PETKIT_DEVICE_IDS.d4h), food: '1' });

    await manager.initializeAccount(account.id);

    const fill = (await shown(feeder.id)).signals?.find(
      (signal) => signal.key === DEVICE_SIGNAL_KEYS.FEEDER_FILL,
    );
    assert.deepEqual(fill?.value, {
      kind: 'text',
      key: 'devices.signals.values.food_low',
    });
  });
});
