import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it, mock } from 'node:test';

import type { IClientOptions } from 'mqtt';

import {
  IotMqttListener,
  type IotMqttClient,
} from '../mqtt/iotMqttListener.ts';
import { readIotConfig, type IotInfo } from '../types/iot.ts';
import { FakeMqttBroker } from './FakeMqttBroker.ts';
import { startFakeBroker } from '../../../services/devices/providers/mqtt/test/fakeBroker.ts';

/** A client that never connects, so a test can drive its events by hand. */
class IdleMqttClient extends EventEmitter implements IotMqttClient {
  readonly options: IClientOptions;

  constructor(options: IClientOptions) {
    super();
    this.options = options;
  }

  subscribe(
    _topic: string,
    _options: { qos: 0 },
    callback: (error: Error | null) => void,
  ): void {
    callback(null);
  }

  end(_force: boolean, _options: object, callback: () => void): void {
    callback();
  }
}

const __dirname = dirname(fileURLToPath(import.meta.url));

function loadFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8'));
}

function fixtureIotConfig(): IotInfo {
  const config = readIotConfig(loadFixture('iot-device-info.json'), 'fixture');
  assert.ok(config);
  return config;
}

describe('IotMqttListener', () => {
  after(() => {
    mock.restoreAll();
  });

  it('connects, subscribes, parses messages, and debounces refresh callbacks', async () => {
    const broker = new FakeMqttBroker();
    const iotConfig = fixtureIotConfig();
    const messageFixture = loadFixture('iot-mqtt-message.json');

    const onMessageEvents: Array<{
      topic: string;
      innerType: number | string | null;
    }> = [];
    let refreshCount = 0;

    const listener = new IotMqttListener({
      iotConfig,
      refreshDebounceMs: 50,
      createClient: broker.createClientFactory(),
      onMessage: (event) => {
        onMessageEvents.push({
          topic: event.topic,
          innerType: event.innerType,
        });
      },
      onRefresh: () => {
        refreshCount += 1;
      },
    });

    await listener.start();
    assert.equal(listener.getConnectionStatus(), 'connecting');

    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(listener.getConnectionStatus(), 'connected');
    assert.equal(broker.getConnectedClients(), 1);

    const topic = `/${iotConfig.productKey}/${iotConfig.deviceName}/user/get`;
    broker.publish(topic, JSON.stringify(messageFixture));

    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(listener.getDiagnostics().messagesReceived, 1);
    assert.equal(onMessageEvents.length, 1);
    assert.equal(onMessageEvents[0]?.topic, topic);
    assert.equal(onMessageEvents[0]?.innerType, 7);

    broker.publish(topic, JSON.stringify(messageFixture));
    broker.publish(topic, JSON.stringify(messageFixture));

    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(refreshCount, 1);

    const recent = listener.getRecentMessages({
      limit: 5,
      topicContains: '/user/get',
    });
    assert.equal(recent.length, 3);

    await listener.stop();
    assert.equal(listener.getConnectionStatus(), 'disconnected');
    assert.equal(broker.getConnectedClients(), 0);
  });

  it('applies exponential reconnect backoff and resets on connect', async () => {
    const iotConfig = fixtureIotConfig();
    const clients: IdleMqttClient[] = [];

    const listener = new IotMqttListener({
      iotConfig,
      createClient: (_url, options) => {
        const created = new IdleMqttClient(options);
        clients.push(created);
        return created;
      },
    });
    await listener.start();

    const [client] = clients;
    assert.ok(client);
    assert.equal(client.options.reconnectPeriod, 10_000);

    client.emit('reconnect');
    assert.equal(client.options.reconnectPeriod, 20_000);
    client.emit('reconnect');
    assert.equal(client.options.reconnectPeriod, 40_000);

    // A successful connect resets the interval back to the base.
    client.emit('connect');
    assert.equal(client.options.reconnectPeriod, 10_000);

    await listener.stop();
  });

  it('still fires a refresh within the max-wait under a continuous message stream', async () => {
    const broker = new FakeMqttBroker();
    const iotConfig = fixtureIotConfig();
    const messageFixture = loadFixture('iot-mqtt-message.json');

    let refreshCount = 0;
    const listener = new IotMqttListener({
      iotConfig,
      refreshDebounceMs: 50,
      refreshMaxWaitMs: 150,
      createClient: broker.createClientFactory(),
      onRefresh: () => {
        refreshCount += 1;
      },
    });

    await listener.start();
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Messages arriving faster than the debounce window must not starve the
    // refresh forever — the max-wait caps the total deferral.
    const topic = `/${iotConfig.productKey}/${iotConfig.deviceName}/user/get`;
    const stream = setInterval(() => {
      broker.publish(topic, JSON.stringify(messageFixture));
    }, 20);
    await new Promise((resolve) => setTimeout(resolve, 300));
    clearInterval(stream);

    assert.ok(
      refreshCount >= 1,
      `expected at least one refresh within the max-wait, got ${refreshCount}`,
    );

    await listener.stop();
  });

  it('reschedules the trailing refresh instead of dropping it while one is in flight', async () => {
    const broker = new FakeMqttBroker();
    const iotConfig = fixtureIotConfig();
    const messageFixture = loadFixture('iot-mqtt-message.json');

    let releaseFirst: () => void = () => {};
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let refreshCount = 0;
    const listener = new IotMqttListener({
      iotConfig,
      refreshDebounceMs: 20,
      createClient: broker.createClientFactory(),
      onRefresh: async () => {
        refreshCount += 1;
        if (refreshCount === 1) await firstGate;
      },
    });

    await listener.start();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const topic = `/${iotConfig.productKey}/${iotConfig.deviceName}/user/get`;
    broker.publish(topic, JSON.stringify(messageFixture));
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(refreshCount, 1);

    // A message landing while the first refresh is still running must produce
    // a trailing refresh once it finishes, not be silently skipped.
    broker.publish(topic, JSON.stringify(messageFixture));
    await new Promise((resolve) => setTimeout(resolve, 40));
    releaseFirst();
    await new Promise((resolve) => setTimeout(resolve, 60));

    assert.equal(refreshCount, 2);

    await listener.stop();
  });

  it('recovers from a failed subscribe once a reconnect round succeeds', async () => {
    const broker = new FakeMqttBroker();
    const iotConfig = fixtureIotConfig();

    const listener = new IotMqttListener({
      iotConfig,
      createClient: broker.createClientFactory(),
    });

    broker.failNextSubscribe();
    await listener.start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(listener.getConnectionStatus(), 'failed');

    // mqtt.js redials on its own; this round's subscribe succeeds.
    broker.dropConnections();
    broker.reconnectAll();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(listener.getConnectionStatus(), 'connected');

    await listener.stop();
  });

  it('marks the listener failed when IoT config is incomplete', async () => {
    const listener = new IotMqttListener({
      iotConfig: { deviceName: 'only-name' },
    });

    await listener.start();
    assert.equal(listener.getConnectionStatus(), 'failed');
  });

  it('drops a frame that is not a JSON object, without a refresh', async () => {
    const broker = new FakeMqttBroker();
    const iotConfig = fixtureIotConfig();
    const delivered: unknown[] = [];
    let refreshCount = 0;
    const listener = new IotMqttListener({
      iotConfig,
      refreshDebounceMs: 10,
      createClient: broker.createClientFactory(),
      onMessage: (event) => delivered.push(event),
      onRefresh: () => {
        refreshCount += 1;
      },
    });
    await listener.start();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const topic = `/${iotConfig.productKey}/${iotConfig.deviceName}/user/get`;
    broker.publish(topic, 'not json at all');
    broker.publish(topic, '[1, 2, 3]');
    await new Promise((resolve) => setTimeout(resolve, 40));

    assert.deepEqual([delivered.length, refreshCount], [0, 0]);
    assert.equal(listener.getConnectionStatus(), 'connected');

    await listener.stop();
  });
});

describe('IotMqttListener over TLS', () => {
  const tlsFixture = (name: string) =>
    readFileSync(join(__dirname, 'fixtures', 'tls', name), 'utf8');

  /** A broker on loopback whose certificate the test root signed. */
  const startTlsBroker = () =>
    startFakeBroker({
      answer: () => 0,
      tls: {
        key: tlsFixture('broker-key.pem'),
        cert: tlsFixture('broker-cert.pem'),
      },
    });

  async function settles(
    listener: IotMqttListener,
    status: 'connected' | 'failed',
  ): Promise<void> {
    for (let wait = 0; wait < 300; wait++) {
      if (listener.getConnectionStatus() === status) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail(`listener is ${listener.getConnectionStatus()}, not ${status}`);
  }

  it('connects to a broker whose certificate chains to the trusted root', async () => {
    const broker = await startTlsBroker();
    const listener = new IotMqttListener({
      iotConfig: {
        ...fixtureIotConfig(),
        mqttHost: `127.0.0.1:${broker.port}`,
      },
      trustedCa: tlsFixture('test-ca.pem'),
    });

    try {
      await listener.start();
      await settles(listener, 'connected');
    } finally {
      await listener.stop();
      await broker.close();
    }
  });

  it('refuses a broker the Aliyun IoT root did not sign', async () => {
    const broker = await startTlsBroker();
    const listener = new IotMqttListener({
      iotConfig: {
        ...fixtureIotConfig(),
        mqttHost: `127.0.0.1:${broker.port}`,
      },
    });

    try {
      await listener.start();
      await settles(listener, 'failed');
      assert.deepEqual(broker.connects, []);
    } finally {
      await listener.stop();
      await broker.close();
    }
  });
});
