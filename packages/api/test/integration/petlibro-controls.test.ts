import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import type {
  DeviceType,
  GetDeviceResponseDTO,
  GetEventsResponseDTO,
} from 'shared';

import { DeviceControl } from '../../src/services/devices/control/DeviceControl.ts';
import {
  REPLAY_FEEDER_SN,
  REPLAY_VISION_FEEDER_SN,
  createPetLibroReplayCloud,
  type PetLibroReplayCloud,
} from '../../src/services/devices/providers/petlibro/test/replayCloud.ts';
import { insertDevice, insertProviderAccount } from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
} from '../helpers/testDb.ts';

const REPLAYED: Record<string, { type: DeviceType; product: string }> = {
  [REPLAY_FEEDER_SN]: { type: 'feeder', product: 'One RFID Smart Feeder' },
  [REPLAY_VISION_FEEDER_SN]: { type: 'feeder', product: 'Granary 2 Vision' },
};

describe('PetLibro feeder actions', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    mock.restoreAll();
    while (cleanups.length) await cleanups.pop()?.();
  });

  /** One feeder on a replayed account, with device actions wired in as the server wires them. */
  const setup = async (
    sn: string,
    prepare?: (cloud: PetLibroReplayCloud) => void,
  ) => {
    const cloud = createPetLibroReplayCloud();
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
    const served = async () =>
      (
        await app.inject({
          method: 'GET',
          url: `/api/events?device_id=${feeder.id}&eventType=food_served`,
        })
      ).json<GetEventsResponseDTO>().total;

    return { run, shown, action, served };
  };

  it('dispenses the portions asked for, and records them as food served', async () => {
    const { run, served } = await setup(REPLAY_FEEDER_SN);
    const before = await served();

    const res = await run('feed', { portions: '2' });

    assert.deepEqual([res.statusCode, (await served()) - before], [200, 1]);
  });

  it('starts the desiccant countdown again', async () => {
    const { run, shown } = await setup(REPLAY_FEEDER_SN);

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
    const { action } = await setup(REPLAY_VISION_FEEDER_SN);

    assert.equal((await action('tare'))?.available, true);
  });

  it('offers no scale to zero on a feeder that does not weigh', async () => {
    const { action } = await setup(REPLAY_FEEDER_SN);

    assert.equal((await action('tare'))?.available ?? false, false);
  });

  it('offers no feeding while the food outlet is jammed', async () => {
    const { action } = await setup(REPLAY_FEEDER_SN, (cloud) =>
      cloud.setRealInfo(REPLAY_FEEDER_SN, { grainOutletState: false }),
    );

    assert.equal((await action('feed'))?.available, false);
  });

  it('says the feeder refused when it was busy', async () => {
    const { run } = await setup(REPLAY_FEEDER_SN, (cloud) =>
      cloud.setRefusingCommands(true),
    );

    const res = await run('feed', { portions: '1' });

    assert.equal(res.statusCode, 502);
  });
});
