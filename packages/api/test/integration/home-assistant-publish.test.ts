import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import type { DeviceSignal } from 'shared';
import {
  insertDevice,
  insertPet,
  insertProviderAccount,
  insertWeightMeasurementEvent,
} from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';
import { DeviceControl } from '../../src/services/devices/control/DeviceControl.ts';
import { EventBus } from '../../src/services/devices/EventBus.ts';
import { PublishingWithdrawRefused } from '../../src/services/devices/providerFailure.ts';
import {
  startMockBroker,
  type MockBroker,
  type ReceivedPublish,
} from '../../src/services/devices/providers/mqtt/test/mockBroker.ts';
import type {
  AccountManager,
  DeviceController,
} from '../../src/services/devices/types.ts';

const WATER_LEVEL: DeviceSignal = {
  key: 'water_level',
  label_key: 'devices.signals.water_level',
  value: { kind: 'percent', value: 60 },
  display: { kind: 'none' },
  icon: 'water',
  category: 'primary',
};

/** What every device of the quiet account reports; a test may change it. */
let reported: DeviceSignal[] = [WATER_LEVEL];

/** An account whose devices report one signal and dial nothing. */
const quietAccount = (accountId: number): AccountManager => ({
  accountId,
  initialize: async () => {},
  shutdown: async () => {},
  discoverDevices: async () => [],
  instantiateDeviceController: (device): DeviceController => ({
    deviceId: device.id,
    connect: async () => {},
    disconnect: async () => {},
    getStatus: () => 'online',
    getSignals: () => reported,
    controls: () => ({
      manifest: () => ({
        settings: [],
        actions: [
          {
            key: 'dev:button.reset_filter',
            label: { text: 'Reset filter' },
            args: {},
            confirm: false,
            available: true,
            group: 'primary',
          },
        ],
        procedures: [],
      }),
      readSettings: () => new Map(),
      validate: () => null,
      submit: async () => ({ status: 'applied' }),
    }),
  }),
});

interface DiscoveryConfig {
  device: { name: string; via_device?: string };
  components: Record<
    string,
    { platform: string; name?: string; topic?: string }
  >;
}

describe('Home Assistant publishing', () => {
  let ctx: TestDbContext;
  let broker: MockBroker;
  let integrationManager: ReturnType<typeof createTestIntegrationManager>;
  const eventBus = new EventBus();
  const started: number[] = [];
  /** What the preview service would render, by device id. */
  const cameraFrames = new Map<number, Buffer>();
  let prefixCounter = 0;

  const waitFor = async (condition: () => boolean, what: string) => {
    for (let i = 0; i < 200 && !condition(); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.ok(condition(), `${what} did not happen in time`);
  };

  const on = (topic: string): ReceivedPublish[] =>
    broker.received.filter((message) => message.topic === topic);

  const last = (topic: string): ReceivedPublish => {
    const messages = on(topic);
    const message = messages[messages.length - 1];
    assert.ok(message, `nothing was published on ${topic}`);
    return message;
  };

  const configOn = (topic: string): DiscoveryConfig => {
    const config: DiscoveryConfig = JSON.parse(last(topic).payload.toString());
    return config;
  };

  const stateOn = (topic: string): Record<string, unknown> => {
    const state: Record<string, unknown> = JSON.parse(
      last(topic).payload.toString(),
    );
    return state;
  };

  /** A connected broker account under a prefix no other test uses. */
  const startBroker = async (
    acceptCommands = false,
  ): Promise<{ id: number; prefix: string }> => {
    prefixCounter += 1;
    const prefix = `ha${prefixCounter}`;
    const account = await insertProviderAccount(ctx.db, {
      provider: 'mqtt',
      name: 'Home broker',
      config: {
        url: broker.url,
        topic_prefix: prefix,
        client_id: prefix,
        accept_commands: acceptCommands,
      },
    });
    await integrationManager.initializeAccount(account.id);
    started.push(account.id);
    await waitFor(
      () => on(`${prefix}/hub/connections/${prefix}/availability`).length > 0,
      'the broker connection',
    );
    return { id: account.id, prefix };
  };

  const startHomeAssistant = async (
    brokerId: number,
    config: Record<string, unknown> = {},
  ): Promise<number> => {
    const account = await insertProviderAccount(ctx.db, {
      provider: 'home_assistant',
      name: 'Home Assistant',
      config: { via: { kind: 'mqtt', account_id: brokerId }, ...config },
    });
    await integrationManager.initializeAccount(account.id);
    started.push(account.id);
    return account.id;
  };

  const accountRow = (id: number) =>
    ctx.db
      .selectFrom('provider_account')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirstOrThrow();

  before(async () => {
    ctx = await createTestDb();
    broker = await startMockBroker({ answer: () => 0 });
    integrationManager = createTestIntegrationManager(ctx.db, {
      eventBus,
      inertProviders: new Map([
        ['esphome', (account) => quietAccount(account.id)],
      ]),
    });
    integrationManager.bindDeviceControl(
      new DeviceControl({ context: integrationManager }),
    );
    integrationManager.bindPreviewCache({
      remember: () => undefined,
      forget: () => undefined,
      getFrames: async (deviceIds) => {
        const frames = new Map<number, Buffer>();
        for (const deviceId of deviceIds) {
          const frame = cameraFrames.get(deviceId);
          if (frame) frames.set(deviceId, frame);
        }
        return frames;
      },
    });
  });

  // Each test owns its accounts: the ones before it are stopped and removed,
  // so no earlier publisher answers a later test's bus events.
  beforeEach(async () => {
    for (const id of started.splice(0).reverse()) {
      await integrationManager.getAccountManager(id)?.shutdown();
    }
    cameraFrames.clear();
    reported = [WATER_LEVEL];
    await ctx.db.deleteFrom('event_record').execute();
    await ctx.db.deleteFrom('device').execute();
    await ctx.db.deleteFrom('pet').execute();
    await ctx.db.deleteFrom('provider_account').execute();
  });

  after(async () => {
    await integrationManager.shutdown();
    await broker.close();
    await destroyTestDb(ctx);
  });

  it('announces the hub and each pet, retained, under the broker prefix', async () => {
    const pet = await insertPet(ctx.db, { name: 'Luna', breed: 'Birman' });
    const { id, prefix } = await startBroker();
    await startHomeAssistant(id);

    const hub = last(`homeassistant/device/${prefix}_hub/config`);
    assert.equal(hub.retain, true);
    const config = configOn(
      `homeassistant/device/${prefix}_pet_${pet.id}/config`,
    );
    assert.equal(config.device.name, 'Luna');
    assert.equal(config.device.via_device, `${prefix}_hub`);
    assert.equal(config.components.presence.platform, 'sensor');
  });

  it('announces on the discovery prefix the account names', async () => {
    const pet = await insertPet(ctx.db, { name: 'Luna' });
    const { id, prefix } = await startBroker();
    await startHomeAssistant(id, { discovery_prefix: 'hadev' });

    assert.equal(on(`hadev/device/${prefix}_pet_${pet.id}/config`).length, 1);
    assert.equal(
      on(`homeassistant/device/${prefix}_pet_${pet.id}/config`).length,
      0,
    );
  });

  it('announces no food or water for a household with no feeder or fountain', async () => {
    const pet = await insertPet(ctx.db, { name: 'Luna' });
    const { id, prefix } = await startBroker();
    await startHomeAssistant(id);

    const { components } = configOn(
      `homeassistant/device/${prefix}_pet_${pet.id}/config`,
    );
    assert.equal(components.food_today, undefined);
    assert.equal(components.water_today, undefined);
  });

  it('publishes a weight once the pet has been weighed', async () => {
    const pet = await insertPet(ctx.db, { name: 'Luna' });
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: pet.id,
      weight: 4200,
      timestamp: new Date(Date.now() - 60_000),
    });
    const { id, prefix } = await startBroker();
    await startHomeAssistant(id);

    const state = stateOn(`${prefix}/hub/pets/${pet.id}/state`);
    assert.equal(state.weight, 4.2);
    assert.equal(last(`${prefix}/hub/pets/${pet.id}/state`).retain, true);
  });

  it('announces a reachable device with the signals it reports', async () => {
    const owner = await insertProviderAccount(ctx.db, { provider: 'esphome' });
    await integrationManager.initializeAccount(owner.id);
    started.push(owner.id);
    const device = await insertDevice(ctx.db, {
      provider_account_id: owner.id,
      type: 'water_fountain',
      name: 'Hallway fountain',
    });
    const { id, prefix } = await startBroker();
    await startHomeAssistant(id);

    const config = configOn(
      `homeassistant/device/${prefix}_device_${device.id}/config`,
    );
    assert.equal(config.device.name, 'Hallway fountain');
    assert.equal(config.components.water_level.platform, 'sensor');
    const state = stateOn(`${prefix}/hub/devices/${device.id}/state`);
    assert.equal(state.water_level, 60);
  });

  it('announces a button for each device action while the broker takes commands', async () => {
    const owner = await insertProviderAccount(ctx.db, { provider: 'esphome' });
    await integrationManager.initializeAccount(owner.id);
    started.push(owner.id);
    const device = await insertDevice(ctx.db, {
      provider_account_id: owner.id,
      type: 'water_fountain',
      name: 'Hallway fountain',
    });
    const { id, prefix } = await startBroker(true);
    await startHomeAssistant(id);

    const { components } = configOn(
      `homeassistant/device/${prefix}_device_${device.id}/config`,
    );
    assert.equal(components.control_dev_button_reset_filter.platform, 'button');
  });

  it("publishes a device's camera picture as a camera entity", async () => {
    const owner = await insertProviderAccount(ctx.db, { provider: 'esphome' });
    await integrationManager.initializeAccount(owner.id);
    started.push(owner.id);
    const device = await insertDevice(ctx.db, {
      provider_account_id: owner.id,
      type: 'litterbox',
      name: 'Litterbox',
    });
    const picture = Buffer.from('jpeg bytes');
    cameraFrames.set(device.id, picture);
    const { id, prefix } = await startBroker();
    await startHomeAssistant(id);

    const topic = `${prefix}/hub/devices/${device.id}/camera`;
    const config = configOn(
      `homeassistant/device/${prefix}_device_${device.id}/config`,
    );
    assert.equal(config.components.camera.platform, 'camera');
    assert.equal(config.components.camera.topic, topic);
    assert.deepEqual(
      [last(topic).payload.equals(picture), last(topic).retain],
      [true, true],
    );
  });

  it('leaves out what the account holds back', async () => {
    const pet = await insertPet(ctx.db, { name: 'Luna' });
    const { id, prefix } = await startBroker();
    await startHomeAssistant(id, {
      publishing: {
        excluded_pet_groups: [{ pet_id: pet.id, groups: ['litterbox'] }],
      },
    });

    const { components } = configOn(
      `homeassistant/device/${prefix}_pet_${pet.id}/config`,
    );
    assert.equal(components.presence.platform, 'sensor');
    assert.equal(components.litterbox_visits_today, undefined);
  });

  /** A fountain announced with its water level, and the account to restart. */
  const announcedFountain = async () => {
    const owner = await insertProviderAccount(ctx.db, { provider: 'esphome' });
    await integrationManager.initializeAccount(owner.id);
    started.push(owner.id);
    const device = await insertDevice(ctx.db, {
      provider_account_id: owner.id,
      type: 'water_fountain',
      name: 'Hallway fountain',
    });
    const { id, prefix } = await startBroker();
    const account = await startHomeAssistant(id);
    return {
      account,
      configTopic: `homeassistant/device/${prefix}_device_${device.id}/config`,
      stateTopic: `${prefix}/hub/devices/${device.id}/state`,
    };
  };

  it('keeps a device entity across a restart while its value is unread', async () => {
    const { account, configTopic } = await announcedFountain();
    const sent = on(configTopic).length;

    reported = [{ ...WATER_LEVEL, value: { kind: 'none' } }];
    await integrationManager.initializeAccount(account);

    const configs = on(configTopic)
      .slice(sent)
      .map(
        (message): DiscoveryConfig => JSON.parse(message.payload.toString()),
      );
    assert.ok(configs.length > 0, 'the restart announced nothing');
    for (const config of configs) {
      assert.equal(config.components.water_level.platform, 'sensor');
      assert.notEqual(config.components.water_level.name, undefined);
    }
  });

  it('reads an unread device value as unknown after a restart', async () => {
    const { account, stateTopic } = await announcedFountain();

    reported = [{ ...WATER_LEVEL, value: { kind: 'none' } }];
    await integrationManager.initializeAccount(account);

    assert.equal(stateOn(stateTopic).water_level, null);
  });

  it('takes away a device entity whose signal is no longer reported', async () => {
    const { account, configTopic } = await announcedFountain();

    reported = [];
    await integrationManager.initializeAccount(account);

    const configs = on(configTopic).map(
      (message): DiscoveryConfig => JSON.parse(message.payload.toString()),
    );
    const [removal, settled] = configs.slice(-2);
    assert.deepEqual(removal.components.water_level, { platform: 'sensor' });
    assert.equal(settled.components.water_level, undefined);
  });

  it('takes a group away from Home Assistant once it is held back', async () => {
    const pet = await insertPet(ctx.db, { name: 'Luna' });
    // A second group, so holding presence back leaves her something to say.
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: pet.id,
      weight: 4200,
      timestamp: new Date(Date.now() - 60_000),
    });
    const { id, prefix } = await startBroker();
    const account = await startHomeAssistant(id);
    const topic = `homeassistant/device/${prefix}_pet_${pet.id}/config`;
    assert.equal(configOn(topic).components.presence.platform, 'sensor');

    await ctx.db
      .updateTable('provider_account')
      .set({
        config: {
          via: { kind: 'mqtt', account_id: id },
          publishing: {
            excluded_pet_groups: [{ pet_id: pet.id, groups: ['presence'] }],
          },
        },
      })
      .where('id', '=', account)
      .execute();
    await integrationManager.initializeAccount(account);

    const configs = on(topic).map(
      (message): DiscoveryConfig => JSON.parse(message.payload.toString()),
    );
    const [removal, settled] = configs.slice(-2);
    assert.deepEqual(removal.components.presence, { platform: 'sensor' });
    assert.equal(settled.components.presence, undefined);
  });

  it('withdraws a pet that has nothing left to publish', async () => {
    const pet = await insertPet(ctx.db, { name: 'Luna' });
    const { id, prefix } = await startBroker();
    const account = await startHomeAssistant(id);

    await ctx.db
      .updateTable('provider_account')
      .set({
        config: {
          via: { kind: 'mqtt', account_id: id },
          publishing: {
            excluded_pet_groups: [{ pet_id: pet.id, groups: ['presence'] }],
          },
        },
      })
      .where('id', '=', account)
      .execute();
    await integrationManager.initializeAccount(account);

    const cleared = last(`homeassistant/device/${prefix}_pet_${pet.id}/config`);
    assert.equal(cleared.payload.length, 0);
  });

  it('says it is publishing, and stops saying so when it shuts down', async () => {
    await insertPet(ctx.db, { name: 'Luna' });
    const { id, prefix } = await startBroker();
    const account = await startHomeAssistant(id);
    const topic = `${prefix}/hub/publishers/${account}/availability`;
    assert.equal(last(topic).payload.toString(), 'online');

    await integrationManager.getAccountManager(account)?.shutdown();

    await waitFor(
      () => last(topic).payload.toString() === 'offline',
      'the offline announcement',
    );
    assert.equal(last(topic).retain, true);
  });

  it('publishes the new state after a record changes', async () => {
    const pet = await insertPet(ctx.db, { name: 'Luna' });
    const { id, prefix } = await startBroker();
    await startHomeAssistant(id);
    const topic = `${prefix}/hub/pets/${pet.id}/state`;
    const before = on(topic).length;

    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: pet.id,
      weight: 4300,
      timestamp: new Date(Date.now() - 1_000),
    });
    eventBus.publish('record.changed', { petIds: [pet.id] });

    await waitFor(() => on(topic).length > before, 'the new state');
    assert.equal(stateOn(topic).weight, 4.3);
  });

  it('is unavailable, with the reason, while its broker is switched off', async () => {
    const off = await insertProviderAccount(ctx.db, {
      provider: 'mqtt',
      name: 'Home broker',
      config: { url: broker.url, topic_prefix: 'unused' },
      enabled: 0,
    });
    const account = await startHomeAssistant(off.id);

    const health = integrationManager.getAccountHealth(account);
    assert.equal(health?.state, 'unavailable');
    assert.equal(health?.reason, 'Home broker is switched off');
  });

  it('fails for good when its broker does not exist', async () => {
    const account = await startHomeAssistant(999_999);

    assert.equal(integrationManager.getAccountHealth(account)?.state, 'failed');
  });

  it('clears everything it announced when asked to, once switched off', async () => {
    const pet = await insertPet(ctx.db, { name: 'Luna' });
    const { id, prefix } = await startBroker();
    const account = await startHomeAssistant(id);
    await ctx.db
      .updateTable('provider_account')
      .set({ enabled: 0 })
      .where('id', '=', account)
      .execute();
    await integrationManager.initializeAccount(account);

    const withdrawn = await integrationManager.withdrawPublished(
      await accountRow(account),
    );

    assert.equal(withdrawn, true);
    const cleared = last(`homeassistant/device/${prefix}_pet_${pet.id}/config`);
    assert.equal(cleared.payload.length, 0);
    assert.equal(cleared.retain, true);
    assert.deepEqual((await accountRow(account)).runtime_state, {});
  });

  it('refuses to clear what a running account announced', async () => {
    await insertPet(ctx.db, { name: 'Luna' });
    const { id } = await startBroker();
    const account = await startHomeAssistant(id);

    await assert.rejects(
      async () =>
        integrationManager.withdrawPublished(await accountRow(account)),
      PublishingWithdrawRefused,
    );
  });
});
