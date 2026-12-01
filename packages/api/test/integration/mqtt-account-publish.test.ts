import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { insertProviderAccount } from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';
import {
  EventBus,
  type MqttMessageEvent,
} from '../../src/services/devices/EventBus.ts';
import { MqttAccountManager } from '../../src/services/devices/providers/mqtt/MqttAccountManager.ts';
import {
  startFakeBroker,
  type FakeBroker,
  type ReceivedPublish,
} from '../../src/services/devices/providers/mqtt/test/fakeBroker.ts';

describe('MqttAccountManager publishing', () => {
  let ctx: TestDbContext;
  let broker: FakeBroker;
  let integrationManager: ReturnType<typeof createTestIntegrationManager>;
  const eventBus = new EventBus();
  const managers: MqttAccountManager[] = [];

  const waitFor = async (condition: () => boolean) => {
    for (let i = 0; i < 100 && !condition(); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.ok(condition(), 'condition was not met in time');
  };

  const receivedOn = (topic: string): ReceivedPublish[] =>
    broker.received.filter((message) => message.topic === topic);

  // One account per test, each under its own prefix: the fake broker keeps
  // every client's publishes in one list, and the prefix tells them apart.
  const startAccount = async (prefix: string): Promise<MqttAccountManager> => {
    const account = await insertProviderAccount(ctx.db, {
      provider: 'mqtt',
      config: { url: broker.url, topic_prefix: prefix, client_id: prefix },
    });
    await integrationManager.initializeAccount(account.id);
    const manager = integrationManager.getAccountManager(account.id);
    assert.ok(manager instanceof MqttAccountManager);
    managers.push(manager);
    await waitFor(
      () =>
        receivedOn(`${prefix}/hub/connections/${prefix}/availability`).length >
        0,
    );
    return manager;
  };

  before(async () => {
    ctx = await createTestDb();
    broker = await startFakeBroker({ answer: () => 0 });
    integrationManager = createTestIntegrationManager(ctx.db, { eventBus });
  });

  after(async () => {
    for (const manager of managers) await manager.shutdown();
    await broker.close();
    await destroyTestDb(ctx);
  });

  it('declares a retained offline will on its availability topic', async () => {
    await startAccount('will');
    const connect = broker.connects.find(
      (packet) =>
        packet.will?.topic === 'will/hub/connections/will/availability',
    );
    assert.ok(connect?.will);
    assert.equal(connect.will.payload?.toString(), 'offline');
    assert.equal(connect.will.retain, true);
    assert.equal(connect.will.qos, 1);
  });

  it('announces online, retained, once connected', async () => {
    await startAccount('birth');
    const [birth] = receivedOn('birth/hub/connections/birth/availability');
    assert.equal(birth.payload.toString(), 'online');
    assert.equal(birth.retain, true);
  });

  it('announces offline when it shuts down', async () => {
    const manager = await startAccount('bye');
    await manager.shutdown();
    await waitFor(
      () => receivedOn('bye/hub/connections/bye/availability').length === 2,
    );
    const [, goodbye] = receivedOn('bye/hub/connections/bye/availability');
    assert.equal(goodbye.payload.toString(), 'offline');
    assert.equal(goodbye.retain, true);
  });

  it('publishes a message with the retain flag it was given', async () => {
    const manager = await startAccount('pub');
    await manager.publish('pub/hub/pets/1/state', '{"weight":4.2}', {
      retain: true,
      qos: 1,
    });
    const [message] = receivedOn('pub/hub/pets/1/state');
    assert.equal(message.payload.toString(), '{"weight":4.2}');
    assert.equal(message.retain, true);
    assert.equal(message.qos, 1);
  });

  it('rejects a publish once the connection is gone', async () => {
    const manager = await startAccount('gone');
    await manager.shutdown();
    await assert.rejects(
      manager.publish('gone/hub/pets/1/state', '{}'),
      /not connected/,
    );
  });

  it('runs a connected listener registered after the connection is up', async () => {
    const manager = await startAccount('late');
    let calls = 0;
    manager.onConnected(() => {
      calls += 1;
    });
    assert.equal(calls, 1);
  });

  it('lends its connection with the topics a borrower needs', async () => {
    const manager = await startAccount('lend');
    const transport = manager.mqttTransport();
    assert.ok(transport);
    assert.equal(transport.topicPrefix, 'lend');
    assert.equal(transport.topicRoot, 'lend/hub');
    assert.deepEqual(transport.availability, {
      topic: 'lend/hub/connections/lend/availability',
      online: 'online',
      offline: 'offline',
    });
    assert.equal(transport.connected, true);
  });

  it('reports the lent connection as down once it has shut down', async () => {
    const manager = await startAccount('lent');
    const transport = manager.mqttTransport();
    assert.ok(transport);
    await manager.shutdown();
    assert.equal(transport.connected, false);
  });

  it('keeps its own hub topics off the bus', async () => {
    const manager = await startAccount('echo');
    const heard: string[] = [];
    eventBus.subscribe<MqttMessageEvent>('mqtt.message', (event) => {
      if (event.accountId === manager.accountId) heard.push(event.topic);
    });
    // The device message goes second, so hearing it shows the hub one had
    // already been through the handler.
    broker.publish('echo/hub/pets/1/state', '{}', true);
    broker.publish('echo/litterbox-1/visit/last', 'frame');
    await waitFor(() => heard.length > 0);
    assert.deepEqual(heard, ['echo/litterbox-1/visit/last']);
  });
});
