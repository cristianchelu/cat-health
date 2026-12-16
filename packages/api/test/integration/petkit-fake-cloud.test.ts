import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { DiscoveredDeviceDTO, GetDeviceResponseDTO } from 'shared';

import {
  FAKE_PETKIT_DEVICE_IDS,
  createPetKitFakeCloud,
  petKitControls,
} from '../../src/services/devices/providers/petkit/test/fakeCloud.ts';
import { insertDevice, insertProviderAccount } from '../helpers/fixtures.ts';
import {
  ControlTimers,
  serveFakeCloud,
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

  /** A PetKit account whose requests go to a fake cloud over HTTP, as a dev install's do. */
  const setup = async () => {
    const cloud = createPetKitFakeCloud();
    const timers = new ControlTimers();
    const server = await serveFakeCloud(
      {
        handle: cloud.handle,
        state: cloud.state,
        controls: petKitControls(cloud, timers),
      },
      { timers },
    );
    const previous = process.env.PETKIT_API_BASE_URL;
    process.env.PETKIT_API_BASE_URL = `${server.url}/`;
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

    return { app, account, manager, register, shown, status };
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
});
