import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import type {
  DeviceType,
  GetDeviceResponseDTO,
  GetEventsResponseDTO,
} from 'shared';

import { DeviceControl } from '../../src/services/devices/control/DeviceControl.ts';
import {
  MOCK_FEEDER_SN,
  MOCK_VISION_FEEDER_SN,
  createPetLibroMockCloud,
  type PetLibroMockCloud,
} from '../../src/services/devices/providers/petlibro/test/mockCloud.ts';
import { insertDevice, insertProviderAccount } from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
} from '../helpers/testDb.ts';

const REPLAYED: Record<string, { type: DeviceType; product: string }> = {
  [MOCK_FEEDER_SN]: { type: 'feeder', product: 'One RFID Smart Feeder' },
  [MOCK_VISION_FEEDER_SN]: { type: 'feeder', product: 'Granary 2 Vision' },
};

describe('PetLibro feeder actions', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    mock.restoreAll();
    while (cleanups.length) await cleanups.pop()?.();
  });

  /** One feeder on a mocked account, with device actions wired in as the server wires them. */
  const setup = async (
    sn: string,
    prepare?: (cloud: PetLibroMockCloud) => void,
  ) => {
    const cloud = createPetLibroMockCloud();
    prepare?.(cloud);
    mock.method(globalThis, 'fetch', cloud.fetchImpl);

    const ctx = await createTestDb();
    const account = await insertProviderAccount(ctx.db, {
      provider: 'petlibro',
      name: 'PetLibro',
      config: { email: 'cat@example.com', password: 'pw', region: 'US' },
    });
    const feeder = await insertDevice(ctx.db, {
      provider_account_id: account.id,
      external_id: sn,
      type: REPLAYED[sn].type,
      config: { product_name: REPLAYED[sn].product },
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
    await manager.initializeAccount(account.id);

    const run = (key: string, args: Record<string, string> = {}) =>
      app.inject({
        method: 'POST',
        url: `/api/devices/${feeder.id}/actions/${key}`,
        payload: args,
      });
    const shown = async () =>
      (
        await app.inject({ method: 'GET', url: `/api/devices/${feeder.id}` })
      ).json<GetDeviceResponseDTO>();
    const action = async (key: string) =>
      (await shown()).controls?.actions.find((found) => found.key === key);
    /** The grams of the newest dispense, once the account has read its records again. */
    const lastServedGrams = async () => {
      await app.inject({
        method: 'POST',
        url: `/api/devices/accounts/${account.id}/reload`,
      });
      const [newest] = (
        await app.inject({
          method: 'GET',
          url: `/api/events?device_id=${feeder.id}&eventType=food_served&limit=1`,
        })
      ).json<GetEventsResponseDTO>().data;
      return newest?.data.type === 'food_served' ? newest.data.amount : null;
    };

    return { run, shown, action, lastServedGrams };
  };

  it('dispenses as many portions as asked for', async () => {
    const { run, lastServedGrams } = await setup(MOCK_FEEDER_SN, (cloud) =>
      cloud.setRealInfo(MOCK_FEEDER_SN, { maxGrainOut: 4 }),
    );

    await run('feed', { portions: '1' });
    const one = await lastServedGrams();
    await run('feed', { portions: '2' });
    const two = await lastServedGrams();

    assert.ok(one);
    assert.equal(two, one * 2);
  });

  it('offers no more portions than the feeder dispenses at once', async () => {
    const { action } = await setup(MOCK_FEEDER_SN, (cloud) =>
      cloud.setRealInfo(MOCK_FEEDER_SN, { maxGrainOut: 3 }),
    );

    const portions = (await action('feed'))?.args.portions;
    assert.deepEqual(
      portions?.kind === 'enum'
        ? portions.options.map((option) => option.value)
        : null,
      ['1', '2', '3'],
    );
  });

  it('starts the desiccant countdown again', async () => {
    const { run, shown } = await setup(MOCK_FEEDER_SN);

    await run('desiccant_replaced');

    const desiccant = (await shown()).signals?.find(
      (signal) => signal.key === 'desiccant',
    );
    assert.equal(
      desiccant?.value.kind === 'days' && desiccant.value.value > 0,
      true,
    );
  });

  it('offers to zero the scale of a feeder that weighs a single bowl', async () => {
    const { action } = await setup(MOCK_VISION_FEEDER_SN);

    assert.equal((await action('tare'))?.available, true);
  });

  it('offers no scale to zero on a feeder that does not weigh', async () => {
    const { action } = await setup(MOCK_FEEDER_SN);

    assert.equal((await action('tare'))?.available ?? false, false);
  });

  it('offers no feeding while the food outlet is jammed', async () => {
    const { action } = await setup(MOCK_FEEDER_SN, (cloud) =>
      cloud.setRealInfo(MOCK_FEEDER_SN, { grainOutletState: false }),
    );

    assert.equal((await action('feed'))?.available, false);
  });

  it('says the feeder refused when it was busy', async () => {
    const { run } = await setup(MOCK_FEEDER_SN, (cloud) =>
      cloud.setRefusingCommands(true),
    );

    const res = await run('feed', { portions: '1' });

    assert.equal(res.statusCode, 502);
  });
});
