// In-memory MQTT test double for IotMqttListener integration tests.

import { EventEmitter } from 'node:events';

import type { IClientOptions } from 'mqtt';
import type {
  IotMqttClient,
  MqttClientFactory,
} from '../mqtt/iotMqttListener.ts';

/** One client the broker handed out; its `options` are the listener's own. */
class MockMqttClient extends EventEmitter implements IotMqttClient {
  connected = false;
  readonly options: IClientOptions;
  private readonly broker: MockMqttBroker;

  constructor(broker: MockMqttBroker, options: IClientOptions) {
    super();
    this.broker = broker;
    this.options = options;
  }

  subscribe(
    topic: string,
    options: { qos: 0 },
    callback: (error: Error | null) => void,
  ): void {
    this.broker.subscribe(this, topic, callback);
  }

  end(_force: boolean, _options: object, callback: () => void): void {
    this.connected = false;
    this.broker.forget(this);
    this.emit('close');
    callback();
  }
}

export class MockMqttBroker {
  readonly url: string;
  private readonly clients = new Set<MockMqttClient>();
  private readonly subscriptions = new Map<MockMqttClient, Set<string>>();
  private nextSubscribeError: Error | null = null;

  constructor(host = '127.0.0.1', port = 0) {
    this.url = `mqtt://${host}:${port || 1883}`;
  }

  createClientFactory(): MqttClientFactory {
    return (_url, options) => {
      const client = new MockMqttClient(this, options);
      this.clients.add(client);
      queueMicrotask(() => {
        client.connected = true;
        client.emit('connect');
      });
      return client;
    };
  }

  /** Real mqtt.js delivers the SUBACK through the subscribe callback; so does this. */
  subscribe(
    client: MockMqttClient,
    topic: string,
    callback: (error: Error | null) => void,
  ): void {
    const error = this.nextSubscribeError;
    this.nextSubscribeError = null;
    if (error) {
      queueMicrotask(() => callback(error));
      return;
    }

    const topics = this.subscriptions.get(client) ?? new Set<string>();
    topics.add(topic);
    this.subscriptions.set(client, topics);
    queueMicrotask(() => callback(null));
  }

  forget(client: MockMqttClient): void {
    this.clients.delete(client);
    this.subscriptions.delete(client);
  }

  getConnectedClients(): number {
    return this.clients.size;
  }

  /** Fail the next subscribe attempt with `error` (SUBACK error), then recover. */
  failNextSubscribe(error = new Error('subscribe refused')): void {
    this.nextSubscribeError = error;
  }

  /** Drop all connections, as if the broker went away (clients emit 'close'). */
  dropConnections(): void {
    for (const client of this.clients) {
      client.connected = false;
      this.subscriptions.delete(client);
      client.emit('close');
    }
  }

  /** Redial every dropped client, mirroring mqtt.js's automatic reconnect. */
  reconnectAll(): void {
    for (const client of this.clients) {
      queueMicrotask(() => {
        client.connected = true;
        client.emit('connect');
      });
    }
  }

  publish(topic: string, payload: string | Buffer): void {
    const body = typeof payload === 'string' ? Buffer.from(payload) : payload;

    for (const client of this.clients) {
      const topics = this.subscriptions.get(client);
      if (!topics?.has(topic)) continue;
      client.emit('message', topic, body);
    }
  }
}
