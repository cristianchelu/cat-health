// Derived from homeassistant_petkit/iot_mqtt.py (PetkitIotMqttListener)

import type { ConnectionOptions } from 'node:tls';

import mqtt, { type IClientOptions } from 'mqtt';

import type { IotInfo } from '../types/iot.ts';
import { ALIYUN_IOT_ROOT_CA } from './aliyunIotRootCa.ts';
import {
  buildPetkitSubscribeTopic,
  buildPetkitWillTopic,
  parseMqttHost,
  signAliyunMqttCredentials,
} from './aliyunSign.ts';
import { parseIotMessage, type ParsedIotMessage } from './parseIotMessage.ts';

export type MqttConnectionStatus =
  | 'not_started'
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'failed';

export interface IotMqttMessageEvent {
  topic: string;
  payloadText: string;
  payloadEncoding: 'utf-8' | 'base64';
  receivedAt: string;
  productKey: string;
  deviceName: string;
  parsed: ParsedIotMessage;
  innerType: number | string | null;
}

export interface IotMqttDiagnostics {
  status: MqttConnectionStatus;
  messagesReceived: number;
  /** Frames that were not a JSON object, and so were dropped. */
  messagesDropped: number;
  lastMessageAt: string | null;
  topics: string[];
}

/** The part of an mqtt.js client the listener drives; `mqtt.connect` returns one. */
export interface IotMqttClient {
  readonly options: IClientOptions;
  on(event: 'connect' | 'reconnect' | 'close', listener: () => void): unknown;
  on(
    event: 'message',
    listener: (topic: string, payload: Buffer) => void,
  ): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  subscribe(
    topic: string,
    options: { qos: 0 },
    callback: (error: Error | null) => void,
  ): unknown;
  end(force: boolean, options: object, callback: () => void): unknown;
}

export type MqttClientFactory = (
  url: string,
  options: IClientOptions,
) => IotMqttClient;

export interface IotMqttListenerOptions {
  iotConfig: IotInfo;
  refreshDebounceMs?: number;
  /**
   * Upper bound on how long a burst of messages can keep deferring the
   * debounced refresh (the debounce resets per message; this does not).
   */
  refreshMaxWaitMs?: number;
  onMessage?: (event: IotMqttMessageEvent) => void;
  onRefresh?: () => void | Promise<void>;
  /**
   * Fires on every connection-status transition (connect, subscribe result,
   * broker close, …) so callers can adapt — e.g. re-pick their poll cadence.
   * Not fired for the deliberate transition in `stop()`.
   */
  onStatusChange?: (status: MqttConnectionStatus) => void;
  createClient?: MqttClientFactory;
  /** The root the broker's certificate must chain to; the Aliyun IoT root unless a test names another. */
  trustedCa?: string;
}

const DEFAULT_REFRESH_DEBOUNCE_MS = 500;
const DEFAULT_REFRESH_MAX_WAIT_MS = 2_000;
const RECENT_MESSAGE_LIMIT = 200;
// Exponential reconnect backoff (upstream: 10s → 300s) instead of a fixed
// 10s redial, to avoid hammering the broker during an outage.
const MQTT_RECONNECT_BASE_MS = 10_000;
const MQTT_RECONNECT_MAX_MS = 300_000;
/**
 * How long a connect may take, TCP through CONNACK, before mqtt.js reports a
 * `connack timeout` and the listener reads as failed; upstream warns at 30s.
 */
const MQTT_CONNECT_TIMEOUT_MS = 30_000;

export class IotMqttListener {
  private readonly iotConfig: IotInfo;
  private readonly refreshDebounceMs: number;
  private readonly refreshMaxWaitMs: number;
  private readonly onMessage?: (event: IotMqttMessageEvent) => void;
  private readonly onRefresh?: () => void | Promise<void>;
  private readonly onStatusChange?: (status: MqttConnectionStatus) => void;
  private readonly createClient: MqttClientFactory;
  private readonly trustedCa: string;

  private client: IotMqttClient | null = null;
  private subscribeTopics: string[] = [];
  private started = false;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private refreshDeadline: number | null = null;
  private refreshInFlight: Promise<void> | null = null;

  private connectionStatus: MqttConnectionStatus = 'not_started';
  private messagesReceived = 0;
  private messagesDropped = 0;
  private lastMessageAt: string | null = null;
  private readonly recentMessages: IotMqttMessageEvent[] = [];

  constructor(options: IotMqttListenerOptions) {
    this.iotConfig = options.iotConfig;
    this.refreshDebounceMs =
      options.refreshDebounceMs ?? DEFAULT_REFRESH_DEBOUNCE_MS;
    this.refreshMaxWaitMs =
      options.refreshMaxWaitMs ?? DEFAULT_REFRESH_MAX_WAIT_MS;
    this.onMessage = options.onMessage;
    this.onRefresh = options.onRefresh;
    this.onStatusChange = options.onStatusChange;
    this.trustedCa = options.trustedCa ?? ALIYUN_IOT_ROOT_CA;
    this.createClient =
      options.createClient ??
      ((url, clientOptions) => mqtt.connect(url, clientOptions));
  }

  /** mqtt.js hands these to `tls.connect`, which `IClientOptions` only partly types. */
  private tlsOptions(): {
    ca: string;
    rejectUnauthorized: boolean;
    minVersion: ConnectionOptions['minVersion'];
  } {
    return {
      ca: this.trustedCa,
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
    };
  }

  getConnectionStatus(): MqttConnectionStatus {
    return this.connectionStatus;
  }

  private setStatus(status: MqttConnectionStatus): void {
    if (status === this.connectionStatus) return;
    this.connectionStatus = status;
    this.onStatusChange?.(status);
  }

  getDiagnostics(): IotMqttDiagnostics {
    return {
      status: this.connectionStatus,
      messagesReceived: this.messagesReceived,
      messagesDropped: this.messagesDropped,
      lastMessageAt: this.lastMessageAt,
      topics: [...this.subscribeTopics],
    };
  }

  getRecentMessages(options?: {
    limit?: number;
    topicContains?: string;
  }): IotMqttMessageEvent[] {
    const limit = options?.limit ?? 1;
    const topicContains = options?.topicContains;
    const messages = topicContains
      ? this.recentMessages.filter((message) =>
          message.topic.includes(topicContains),
        )
      : this.recentMessages;

    if (limit <= 0) return [];
    return messages.slice(-limit);
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;

    const { mqttHost, deviceName, deviceSecret, productKey } = this.iotConfig;
    if (!mqttHost || !deviceName || !deviceSecret || !productKey) {
      this.setStatus('failed');
      return;
    }

    let endpoint;
    try {
      endpoint = parseMqttHost(mqttHost);
    } catch {
      this.setStatus('failed');
      return;
    }

    const credentials = signAliyunMqttCredentials({
      productKey,
      deviceName,
      deviceSecret,
      clientId: deviceName,
    });

    const subscribeTopic = buildPetkitSubscribeTopic({
      productKey,
      deviceName,
    });
    const willTopic = buildPetkitWillTopic({ productKey, deviceName });
    this.subscribeTopics = [subscribeTopic];
    this.setStatus('connecting');

    const client = this.createClient(
      `mqtts://${endpoint.host}:${endpoint.port}`,
      {
        ...this.tlsOptions(),
        connectTimeout: MQTT_CONNECT_TIMEOUT_MS,
        clientId: credentials.clientId,
        username: credentials.username,
        password: credentials.password,
        clean: false,
        protocolVersion: 4,
        keepalive: 60,
        reconnectPeriod: MQTT_RECONNECT_BASE_MS,
        will: {
          topic: willTopic,
          payload: JSON.stringify({ status: 'offline' }),
          qos: 0,
          retain: false,
        },
      },
    );

    client.on('reconnect', () => {
      // Widen the redial interval each attempt; reset on a successful connect.
      const current = client.options.reconnectPeriod ?? MQTT_RECONNECT_BASE_MS;
      client.options.reconnectPeriod = Math.min(
        MQTT_RECONNECT_MAX_MS,
        Math.max(MQTT_RECONNECT_BASE_MS, current) * 2,
      );
    });

    client.on('connect', () => {
      client.options.reconnectPeriod = MQTT_RECONNECT_BASE_MS;
      // Every broker session starts a fresh subscribe round: a 'failed' from a
      // previous round must not outlive a redial whose subscribes succeed. The
      // guard below stays per-round so topic B's success cannot mask topic A's
      // failure within the same round.
      this.setStatus('connecting');
      for (const topic of this.subscribeTopics) {
        client.subscribe(topic, { qos: 0 }, (error) => {
          if (error) {
            this.setStatus('failed');
            return;
          }
          if (this.connectionStatus !== 'failed') {
            this.setStatus('connected');
          }
        });
      }
    });

    client.on('message', (topic, payload) => {
      this.handleMessage(topic, payload);
    });

    client.on('error', () => {
      if (this.connectionStatus === 'connecting') {
        this.setStatus('failed');
      }
    });

    client.on('close', () => {
      if (this.connectionStatus !== 'failed') {
        this.setStatus('disconnected');
      }
    });

    this.client = client;
  }

  async stop(): Promise<void> {
    this.started = false;

    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    this.refreshDeadline = null;

    const client = this.client;
    this.client = null;
    this.subscribeTopics = [];

    if (!client) {
      this.connectionStatus = 'disconnected';
      return;
    }

    await new Promise<void>((resolve) => {
      client.end(false, {}, () => resolve());
    });

    this.connectionStatus = 'disconnected';
  }

  /**
   * A frame that is not a JSON object is counted and dropped: it neither
   * reaches `onMessage` nor schedules a refresh.
   */
  private handleMessage(topic: string, payload: Buffer): void {
    this.messagesReceived += 1;
    this.lastMessageAt = new Date().toISOString();

    // PetKit IoT frames are UTF-8 JSON text. Buffer.toString('utf8') never
    // throws (invalid bytes become U+FFFD), so there is no base64 fallback to
    // branch on.
    const payloadText = payload.toString('utf8');
    const payloadEncoding = 'utf-8' as const;

    const parsed = parseIotMessage(payloadText);
    if (!parsed) {
      this.messagesDropped += 1;
      return;
    }
    const innerType = parsed.payload?.inner?.innerType ?? null;

    const event: IotMqttMessageEvent = {
      topic,
      payloadText,
      payloadEncoding,
      receivedAt: this.lastMessageAt,
      productKey: this.iotConfig.productKey ?? '',
      deviceName: this.iotConfig.deviceName ?? '',
      parsed,
      innerType,
    };

    this.recentMessages.push(event);
    if (this.recentMessages.length > RECENT_MESSAGE_LIMIT) {
      this.recentMessages.shift();
    }

    this.onMessage?.(event);
    this.scheduleRefresh();
  }

  private scheduleRefresh(): void {
    if (!this.onRefresh) return;

    // The debounce resets per message, so a continuous stream would defer the
    // refresh forever; the deadline set with the first pending message caps
    // the total deferral.
    const now = Date.now();
    this.refreshDeadline ??= now + this.refreshMaxWaitMs;
    const delay = Math.max(
      0,
      Math.min(this.refreshDebounceMs, this.refreshDeadline - now),
    );

    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
    }

    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      this.refreshDeadline = null;
      if (this.refreshInFlight) {
        // A refresh is still running: reschedule the trailing refresh rather
        // than dropping the messages that landed in the meantime.
        this.scheduleRefresh();
        return;
      }

      this.refreshInFlight = Promise.resolve()
        .then(() => this.onRefresh?.())
        .finally(() => {
          this.refreshInFlight = null;
        });
    }, delay);
  }
}
