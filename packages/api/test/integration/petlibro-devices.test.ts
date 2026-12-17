import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import {
  scoreDeviceSignal,
  type DeviceType,
  type GetDeviceResponseDTO,
} from 'shared';

import {
  REPLAY_FEEDER_SN,
  REPLAY_FOUNTAIN_SN,
  REPLAY_LITTER_BOX_SN,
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

  const setup = async (
    registered: string[],
    {
      latencyMs = 0,
      prepare,
    }: {
      latencyMs?: number;
      /** Changes the replayed cloud before the account's first poll. */
      prepare?: (cloud: PetLibroReplayCloud) => void;
    } = {},
  ) => {
    const cloud = createPetLibroReplayCloud();
    prepare?.(cloud);
    const answer: typeof fetch = async (input, init) => {
      await setTimeout(latencyMs);
      return cloud.fetchImpl(input, init);
    };
    mock.method(globalThis, 'fetch', answer);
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

    /** One signal of a device, as the card words and colours it. */
    const shown = async (sn: string, key: string) => {
      const id = ids.get(sn);
      assert.ok(id);
      const { signals } = await device(id);
      const signal = signals?.find((candidate) => candidate.key === key);
      assert.ok(signal, `no ${key} signal`);
      return {
        value: signal.value,
        tone: scoreDeviceSignal(signal).tone,
      };
    };

    /** Registers a replayed device the way the discovery step does. */
    const register = async (sn: string) => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/devices',
        payload: {
          name: REPLAYED[sn].product,
          type: REPLAYED[sn].type,
          provider_account_id: account.id,
          external_id: sn,
          config: { product_name: REPLAYED[sn].product },
        },
      });
      assert.equal(res.statusCode, 200, res.body);
      return res.json<GetDeviceResponseDTO>().id;
    };

    /** The device as the API answers for it, by serial. */
    const deviceOf = async (sn: string) => {
      const id = ids.get(sn);
      assert.ok(id);
      return device(id);
    };

    return { device, deviceOf, readings, shown, register };
  };

  it('names the model the cloud lists the device as', async () => {
    const { deviceOf } = await setup([REPLAY_FOUNTAIN_SN]);

    assert.equal(
      (await deviceOf(REPLAY_FOUNTAIN_SN)).model,
      'Dockstream Smart Fountain',
    );
  });

  it("reads a fountain's water level, filter and cleaning countdowns from the cloud", async () => {
    const { readings } = await setup([REPLAY_FOUNTAIN_SN]);

    assert.deepEqual(await readings(REPLAY_FOUNTAIN_SN), {
      water_level: { kind: 'percent', value: 69 },
      filter_life: { kind: 'days', value: 14 },
      deep_clean: { kind: 'days', value: 14 },
      signal_strength: { kind: 'number', value: -67, unit: 'dBm' },
    });
  });

  it("reads a feeder's food level and when its desiccant is due", async () => {
    const { readings } = await setup([REPLAY_FEEDER_SN]);

    assert.deepEqual(await readings(REPLAY_FEEDER_SN), {
      feeder_fill: {
        kind: 'text',
        key: 'devices.signals.values.food_sufficient',
      },
      desiccant: { kind: 'days', value: -58 },
      signal_strength: { kind: 'number', value: -53, unit: 'dBm' },
    });
  });

  it('warns that food is low once the hopper says so', async () => {
    const { shown } = await setup([REPLAY_FEEDER_SN], {
      prepare: (cloud) =>
        cloud.setRealInfo(REPLAY_FEEDER_SN, { surplusGrain: false }),
    });

    assert.deepEqual(await shown(REPLAY_FEEDER_SN, 'feeder_fill'), {
      value: { kind: 'text', key: 'devices.signals.values.food_low' },
      tone: 'soon',
    });
  });

  it('alarms that food is jammed once the outlet is blocked', async () => {
    const { shown } = await setup([REPLAY_FEEDER_SN], {
      prepare: (cloud) =>
        cloud.setRealInfo(REPLAY_FEEDER_SN, { grainOutletState: false }),
    });

    assert.deepEqual(await shown(REPLAY_FEEDER_SN, 'food_jam'), {
      value: { kind: 'flag', on: true },
      tone: 'now',
    });
  });

  it('shows the backup battery while the feeder runs on it', async () => {
    const { shown } = await setup([REPLAY_FEEDER_SN], {
      prepare: (cloud) =>
        cloud.setRealInfo(REPLAY_FEEDER_SN, {
          powerMode: 2,
          electricQuantity: 40,
        }),
    });

    assert.deepEqual((await shown(REPLAY_FEEDER_SN, 'battery'))?.value, {
      kind: 'percent',
      value: 40,
    });
  });

  it("reads a litter box's litter, consumables and waste bin", async () => {
    const { readings } = await setup([REPLAY_LITTER_BOX_SN]);

    assert.deepEqual(await readings(REPLAY_LITTER_BOX_SN), {
      litter_remaining: {
        kind: 'text',
        key: 'devices.signals.values.litter_sufficient',
      },
      filter_life: { kind: 'days', value: 41 },
      deep_clean: { kind: 'days', value: 63 },
      drum_liner: { kind: 'days', value: 25 },
      waste_since_scoop: {
        kind: 'text',
        key: 'devices.signals.values.bin_not_full',
      },
      signal_strength: { kind: 'number', value: -61, unit: 'dBm' },
    });
  });

  it('alarms that the litter is low once the box says so', async () => {
    const { shown } = await setup([REPLAY_LITTER_BOX_SN], {
      prepare: (cloud) =>
        cloud.setRealInfo(REPLAY_LITTER_BOX_SN, {
          warehouseSurplusGrain: 'LOW',
        }),
    });

    assert.deepEqual(await shown(REPLAY_LITTER_BOX_SN, 'litter_remaining'), {
      value: { kind: 'text', key: 'devices.signals.values.litter_low' },
      tone: 'now',
    });
  });

  it('alarms when the waste bin is taken out', async () => {
    const { shown } = await setup([REPLAY_LITTER_BOX_SN], {
      prepare: (cloud) =>
        cloud.setRealInfo(REPLAY_LITTER_BOX_SN, {
          rubbishInplaceState: false,
        }),
    });

    assert.deepEqual(await shown(REPLAY_LITTER_BOX_SN, 'bin_missing'), {
      value: { kind: 'flag', on: true },
      tone: 'now',
    });
  });

  it('alarms when the box says it stopped working', async () => {
    const { shown } = await setup([REPLAY_LITTER_BOX_SN], {
      prepare: (cloud) =>
        cloud.setRealInfo(REPLAY_LITTER_BOX_SN, {
          deviceStoppedWorking: true,
        }),
    });

    assert.deepEqual(await shown(REPLAY_LITTER_BOX_SN, 'device_fault'), {
      value: { kind: 'flag', on: true },
      tone: 'now',
    });
  });

  it('alarms when the box reports a door error', async () => {
    const { shown } = await setup([REPLAY_LITTER_BOX_SN], {
      prepare: (cloud) =>
        cloud.setRealInfo(REPLAY_LITTER_BOX_SN, { barnDoorError: true }),
    });

    assert.deepEqual(await shown(REPLAY_LITTER_BOX_SN, 'door_fault'), {
      value: { kind: 'flag', on: true },
      tone: 'now',
    });
  });

  it('alarms once the drum liner is due', async () => {
    const { shown } = await setup([REPLAY_LITTER_BOX_SN], {
      prepare: (cloud) =>
        cloud.setDataRealInfo(REPLAY_LITTER_BOX_SN, { remainingMatDays: 0 }),
    });

    assert.equal((await shown(REPLAY_LITTER_BOX_SN, 'drum_liner')).tone, 'now');
  });

  it('reports devices registered after the first poll as soon as registration returns', async () => {
    // Latency keeps the first registration's poll in flight while the
    // wizard's next POST arrives, as it is against the real cloud.
    const { device, register } = await setup([], { latencyMs: 20 });

    const fountain = await register(REPLAY_FOUNTAIN_SN);
    const litterBox = await register(REPLAY_LITTER_BOX_SN);

    assert.deepEqual(
      [(await device(fountain)).status, (await device(litterBox)).status],
      ['online', 'online'],
    );
  });
});
