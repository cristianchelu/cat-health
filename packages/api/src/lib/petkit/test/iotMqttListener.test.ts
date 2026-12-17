import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it, mock } from 'node:test';

import {
  IotMqttListener,
  type IotMqttListenerOptions,
} from '../mqtt/iotMqttListener.ts';
import { readIotConfig, type IotInfo } from '../types/iot.ts';
import { MockMqttBroker } from './MockMqttBroker.ts';
import { startMockBroker } from '../../../services/devices/providers/mqtt/test/mockBroker.ts';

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

  /** A listener on a mock broker, connected, and the topic it subscribed to. */
  async function connectedListener(
    options: Omit<IotMqttListenerOptions, 'iotConfig' | 'createClient'> = {},
  ) {
    const broker = new MockMqttBroker();
    const iotConfig = fixtureIotConfig();
    const listener = new IotMqttListener({
      ...options,
      iotConfig,
      createClient: broker.createClientFactory(),
    });
    await listener.start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const topic = `/${iotConfig.productKey}/${iotConfig.deviceName}/user/get`;
    const publish = () =>
      broker.publish(
        topic,
        JSON.stringify(loadFixture('iot-mqtt-message.json')),
      );
    return { broker, listener, topic, publish };
  }

  it('connects to the broker and subscribes', async () => {
    const { broker, listener } = await connectedListener();

    assert.deepEqual(
      [listener.getConnectionStatus(), broker.getConnectedClients()],
      ['connected', 1],
    );

    await listener.stop();
  });

  it('debounces a burst of messages into one refresh', async () => {
    let refreshCount = 0;
    const { listener, publish } = await connectedListener({
      refreshDebounceMs: 50,
      onRefresh: () => {
        refreshCount += 1;
      },
    });

    publish();
    publish();
    publish();
    await new Promise((resolve) => setTimeout(resolve, 120));

    assert.equal(refreshCount, 1);

    await listener.stop();
  });

  it('disconnects from the broker on stop', async () => {
    const { broker, listener } = await connectedListener();

    await listener.stop();

    assert.deepEqual(
      [listener.getConnectionStatus(), broker.getConnectedClients()],
      ['disconnected', 0],
    );
  });

  it('still fires a refresh within the max-wait under a continuous message stream', async () => {
    const broker = new MockMqttBroker();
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
    const broker = new MockMqttBroker();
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

    broker.publish(topic, JSON.stringify(messageFixture));
    await new Promise((resolve) => setTimeout(resolve, 40));
    releaseFirst();
    await new Promise((resolve) => setTimeout(resolve, 60));

    assert.equal(refreshCount, 2);

    await listener.stop();
  });

  it('recovers from a failed subscribe once a reconnect round succeeds', async () => {
    const broker = new MockMqttBroker();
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

  it('leaves a will on the topic PetKit reads device updates from', async () => {
    const broker = new MockMqttBroker();
    const iotConfig = fixtureIotConfig();
    const createClient = broker.createClientFactory();
    const willTopics: Array<string | undefined> = [];
    const listener = new IotMqttListener({
      iotConfig,
      createClient: (url, options) => {
        willTopics.push(options.will?.topic);
        return createClient(url, options);
      },
    });

    await listener.start();
    await listener.stop();

    assert.deepEqual(willTopics, [
      `/${iotConfig.productKey}/${iotConfig.deviceName}/user/update`,
    ]);
  });

  it('marks the listener failed when its mqtt host names no host', async () => {
    const listener = new IotMqttListener({
      iotConfig: { ...fixtureIotConfig(), mqttHost: ':1883' },
      createClient: () => assert.fail('no broker should be dialled'),
    });

    await listener.start();
    assert.equal(listener.getConnectionStatus(), 'failed');
  });

  it('marks the listener failed when IoT config is incomplete', async () => {
    const listener = new IotMqttListener({
      iotConfig: { deviceName: 'only-name' },
    });

    await listener.start();
    assert.equal(listener.getConnectionStatus(), 'failed');
  });

  it('drops a frame that is not a JSON object, without a refresh', async () => {
    const broker = new MockMqttBroker();
    const iotConfig = fixtureIotConfig();
    let refreshCount = 0;
    const listener = new IotMqttListener({
      iotConfig,
      refreshDebounceMs: 10,
      createClient: broker.createClientFactory(),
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

    assert.equal(refreshCount, 0);
    assert.equal(listener.getConnectionStatus(), 'connected');

    await listener.stop();
  });
});

describe('IotMqttListener over TLS', () => {
  const tlsFixture = (name: string) =>
    readFileSync(join(__dirname, 'fixtures', 'tls', name), 'utf8');

  /** A broker on loopback whose certificate the test root signed. */
  const startTlsBroker = () =>
    startMockBroker({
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
