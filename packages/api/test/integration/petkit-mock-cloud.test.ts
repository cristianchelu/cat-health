import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  DEVICE_SIGNAL_KEYS,
  type DiscoveredDeviceDTO,
  type GetDeviceResponseDTO,
} from 'shared';

import {
  MOCK_PETKIT_DEVICE_IDS,
  createPetKitMockCloud,
  petKitControls,
  petKitPanel,
} from '../../src/services/devices/providers/petkit/test/mockCloud.ts';
import { DeviceControl } from '../../src/services/devices/control/DeviceControl.ts';
import { insertDevice, insertProviderAccount } from '../helpers/fixtures.ts';
import {
  ControlTimers,
  serveMockClouds,
} from '../helpers/mockCloud/mockCloudServer.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
} from '../helpers/testDb.ts';

describe('PetKit through the mock cloud', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length) await cleanups.pop()?.();
  });

  /**
   * A PetKit account whose requests go to the mock over HTTP, mounted at
   * `/petkit` as the dev server mounts it, so the gateway the region lookup
   * hands back has to keep the prefix.
   */
  const setup = async () => {
    const cloud = createPetKitMockCloud();
    const timers = new ControlTimers();
    const server = await serveMockClouds(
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
    const app = await createTestApp(ctx, {
      integrationManager: manager,
      deviceControl: new DeviceControl({ context: manager }),
    });
    cleanups.push(async () => {
      await manager.shutdown();
      await app.close();
      await destroyTestDb(ctx);
    });

    const register = (
      type: 't6' | 'd4h' | 'd4sh',
      deviceType: 'litterbox' | 'feeder',
    ) =>
      insertDevice(ctx.db, {
        provider_account_id: account.id,
        external_id: String(MOCK_PETKIT_DEVICE_IDS[type]),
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
    control('account', { id: String(MOCK_PETKIT_DEVICE_IDS.d4h), on: 'false' });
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
    control('state', { id: String(MOCK_PETKIT_DEVICE_IDS.d4h), food: '1' });

    await manager.initializeAccount(account.id);

    const fill = (await shown(feeder.id)).signals?.find(
      (signal) => signal.key === DEVICE_SIGNAL_KEYS.FEEDER_FILL,
    );
    assert.deepEqual(fill?.value, {
      kind: 'text',
      key: 'devices.signals.values.food_low',
    });
  });

  it('sets an empty D4SH hopper back to sufficient once it is refilled', async () => {
    const { app, account, manager, register, shown, control } = await setup();
    const feeder = await register('d4sh', 'feeder');
    control('state', { id: String(MOCK_PETKIT_DEVICE_IDS.d4sh), food1: '0' });
    await manager.initializeAccount(account.id);

    const res = await app.inject({
      method: 'POST',
      url: `/api/devices/${feeder.id}/actions/food_refilled`,
      payload: {},
    });

    const fill = (await shown(feeder.id)).signals?.find(
      (signal) => signal.key === DEVICE_SIGNAL_KEYS.FEEDER_FILL,
    );
    assert.deepEqual(
      [
        res.statusCode,
        fill?.display.kind === 'split'
          ? fill.display.cells.map((cell) => cell.value)
          : null,
      ],
      [
        200,
        [
          { kind: 'text', key: 'devices.signals.values.food_sufficient' },
          { kind: 'text', key: 'devices.signals.values.food_sufficient' },
        ],
      ],
    );
  });

  it('offers no refill while every hopper has food', async () => {
    const { account, manager, register, shown } = await setup();
    const feeder = await register('d4sh', 'feeder');
    await manager.initializeAccount(account.id);

    const refill = (await shown(feeder.id)).controls?.actions.find(
      (action) => action.key === 'food_refilled',
    );
    assert.equal(refill?.available, false);
  });
});
