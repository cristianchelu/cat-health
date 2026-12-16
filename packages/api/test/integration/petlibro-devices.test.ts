import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import type { DeviceType, GetDeviceResponseDTO } from 'shared';

import {
  REPLAY_FEEDER_SN,
  REPLAY_FOUNTAIN_SN,
  REPLAY_LITTER_BOX_SN,
  createPetLibroReplayCloud,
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
  [REPLAY_FOUNTAIN_SN]: {
    type: 'water_fountain',
    product: 'Dockstream Smart Fountain',
  },
  [REPLAY_LITTER_BOX_SN]: {
    type: 'litterbox',
    product: 'Luma Smart Litter Box',
  },
};

describe('PetLibro devices', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    mock.restoreAll();
    while (cleanups.length) await cleanups.pop()?.();
  });

  const setup = async (registered: string[]) => {
    const cloud = createPetLibroReplayCloud();
    mock.method(globalThis, 'fetch', cloud.fetchImpl);
    const ctx = await createTestDb();
    const account = await insertProviderAccount(ctx.db, {
      provider: 'petlibro',
      name: 'PetLibro',
      config: { email: 'cat@example.com', password: 'pw', region: 'US' },
    });
    const ids = new Map<string, number>();
    for (const sn of registered) {
      const device = await insertDevice(ctx.db, {
        provider_account_id: account.id,
        external_id: sn,
        type: REPLAYED[sn].type,
        config: { product_name: REPLAYED[sn].product },
      });
      ids.set(sn, device.id);
    }

    const manager = createTestIntegrationManager(ctx.db);
    const app = await createTestApp(ctx, { integrationManager: manager });
    cleanups.push(async () => {
      await manager.shutdown();
      await app.close();
      await destroyTestDb(ctx);
    });
    await manager.initializeAccount(account.id);

    const device = async (id: number) => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/devices/${id}`,
      });
      assert.equal(res.statusCode, 200);
      return res.json<GetDeviceResponseDTO>();
    };

    /** What the card reads, keyed by signal. */
    const readings = async (sn: string) => {
      const id = ids.get(sn);
      assert.ok(id);
      const { signals } = await device(id);
      return Object.fromEntries(
        (signals ?? []).map((signal) => [signal.key, signal.value]),
      );
    };

    return { readings };
  };

  it("reads a fountain's water level, filter and cleaning countdowns from the cloud", async () => {
    const { readings } = await setup([REPLAY_FOUNTAIN_SN]);

    assert.deepEqual(await readings(REPLAY_FOUNTAIN_SN), {
      water_level: { kind: 'percent', value: 69 },
      filter_life: { kind: 'days', value: 14 },
      deep_clean: { kind: 'days', value: 14 },
      signal_strength: { kind: 'number', value: -67, unit: 'dBm' },
    });
  });

  it("reads whether a feeder's food is low and when its desiccant is due", async () => {
    const { readings } = await setup([REPLAY_FEEDER_SN]);

    assert.deepEqual(await readings(REPLAY_FEEDER_SN), {
      feeder_fill: { kind: 'text', key: 'devices.signals.values.food_enough' },
      desiccant: { kind: 'days', value: -58 },
      signal_strength: { kind: 'number', value: -53, unit: 'dBm' },
    });
  });

  it("reads whether a litter box's waste bin is full", async () => {
    const { readings } = await setup([REPLAY_LITTER_BOX_SN]);

    assert.deepEqual(await readings(REPLAY_LITTER_BOX_SN), {
      waste_since_scoop: {
        kind: 'text',
        key: 'devices.signals.values.bin_not_full',
      },
    });
  });
});
