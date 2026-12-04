import mqtt, { type MqttClient } from 'mqtt';
import {
  MqttRuntimeStateSchema,
  parseWithSchema,
  type MqttAccountConfig,
  type MqttRuntimeState,
} from 'shared';
import type {
  AccountManager,
  Device,
  DeviceCommands,
  DeviceController,
  DiscoveredDevice,
  MqttPublishOptions,
  MqttTransport,
  ProviderAccount,
  AccountDeps,
} from '../../types.ts';
import {
  buildMqttClientOptions,
  describeMqttConnectError,
  endClient,
  hubAvailabilityTopic,
  hubTopicRoot,
  isMqttCredentialsRefusal,
  mintMqttClientId,
  MQTT_AVAILABILITY_OFFLINE,
  MQTT_AVAILABILITY_ONLINE,
  parseMqttAccountConfig,
  topicPrefixOf,
} from './mqttConnection.ts';
import type { MqttMessageEvent, RecordChangedEvent } from '../../EventBus.ts';
import {
  commandTopicsUnder,
  parseMqttCommand,
  type MqttCommand,
} from './mqttCommands.ts';
import { ProviderPermanentError } from '../../providerFailure.ts';

const OFFLINE_ANNOUNCE_TIMEOUT_MS = 1_000;

/**
 * Owns the one connection to a broker. Ingest, Home Assistant publishing and
 * the diagnostic-blob path all multiplex over it
 * (summaries/mqtt-integration-plan.md §5.2). It subscribes to the account's
 * topic prefix and republishes what devices send on the EventBus as
 * `mqtt.message`, publishes for the app under the prefix's hub node, and
 * carries out the device commands sent there when it accepts them. It
 * registers no devices yet.
 */
export class MqttAccountManager implements AccountManager {
  readonly accountId: number;
  private readonly config: MqttAccountConfig;
  private readonly runtime: MqttRuntimeState;
  private readonly deps: AccountDeps;
  private client: MqttClient | null = null;
  /** What the broker or the socket last said, for the close that follows it. */
  private lastFailure: unknown = null;
  private readonly connectedListeners = new Set<() => void>();
  private transport: MqttTransport | undefined;

  constructor(account: ProviderAccount, deps: AccountDeps) {
    this.accountId = account.id;
    this.deps = deps;
    const config = parseMqttAccountConfig(account.config);
    if (!config) {
      throw new Error('MQTT account config must include a broker URL');
    }
    this.config = config;
    this.runtime = {
      ...(parseWithSchema(MqttRuntimeStateSchema, account.runtime_state) ?? {}),
    };
  }

  /**
   * Resolves once the connection is set up, not once the broker answers:
   * a broker that is down at startup must not hold every other account's
   * initialization hostage. Reconnects are off; a closed connection is
   * reported through `deps.health`, whose backoff is the only retry.
   */
  async initialize(): Promise<void> {
    const clientId = await this.ensureClientId();
    const availability = hubAvailabilityTopic(this.config, clientId);
    const ownTopics = `${hubTopicRoot(this.config)}/`;
    const client = mqtt.connect(
      this.config.url,
      buildMqttClientOptions(this.config, clientId, {
        reconnectPeriod: 0,
        will: {
          topic: availability,
          payload: MQTT_AVAILABILITY_OFFLINE,
          qos: 1,
          retain: true,
        },
      }),
    );
    client.on('connect', () => {
      this.lastFailure = null;
      this.deps.logger.log(
        `MQTT account ${this.accountId} connected to ${this.config.url}`,
      );
      client.publish(availability, MQTT_AVAILABILITY_ONLINE, {
        qos: 1,
        retain: true,
      });
      for (const listener of this.connectedListeners) listener();
    });
    client.on('error', (error) => {
      this.lastFailure = error;
    });
    client.on('close', () => {
      if (this.client !== client) return;
      const cause = this.lastFailure;
      const reason = cause
        ? describeMqttConnectError(cause)
        : 'Broker closed the connection';
      this.deps.health.fail(
        isMqttCredentialsRefusal(cause)
          ? new ProviderPermanentError(reason, { cause })
          : new Error(reason, { cause }),
      );
    });
    client.on('message', (topic, payload, packet) => {
      // The prefix subscription echoes the app's own publishes back, and
      // commands are the only thing anyone else sends there.
      if (topic.startsWith(ownTopics)) {
        // A retained command would run again on every reconnect.
        if (this.config.accept_commands && !packet.retain) {
          void this.runCommand(topic, payload);
        }
        return;
      }
      const event: MqttMessageEvent = {
        accountId: this.accountId,
        topic,
        payload,
        retain: packet.retain,
      };
      this.deps.eventBus.publish('mqtt.message', event);
    });
    // Queued until CONNACK and re-sent by MQTT.js after every reconnect.
    client.subscribe(`${topicPrefixOf(this.config)}/#`, { qos: 1 }, (error) => {
      if (error) {
        this.deps.logger.warn(
          `MQTT account ${this.accountId} could not subscribe: ${error.message}`,
        );
      }
    });
    this.client = client;
    this.transport = this.lend(client, availability);
  }

  /** The connection as a borrower sees it; it reads as down once replaced. */
  private lend(client: MqttClient, availability: string): MqttTransport {
    const isCurrent = () => this.client === client && client.connected;
    return {
      topicPrefix: topicPrefixOf(this.config),
      topicRoot: hubTopicRoot(this.config),
      availability: {
        topic: availability,
        online: MQTT_AVAILABILITY_ONLINE,
        offline: MQTT_AVAILABILITY_OFFLINE,
      },
      get connected() {
        return isCurrent();
      },
      publish: (topic, payload, options) =>
        this.publish(topic, payload, options),
      onConnected: (listener) => this.onConnected(listener),
      ...(this.config.accept_commands && this.deps.controls
        ? { commands: commandTopicsUnder(hubTopicRoot(this.config)) }
        : {}),
    };
  }

  /**
   * Carries out one command through `DeviceControl`, which validates it
   * against the device's controls. Nothing answers on the broker: the
   * device's published state is the answer.
   */
  private async runCommand(topic: string, payload: Buffer): Promise<void> {
    const { controls, logger, eventBus } = this.deps;
    const command = parseMqttCommand(hubTopicRoot(this.config), topic, payload);
    if (command === null || !controls) return;
    if (typeof command === 'string') {
      logger.warn(`MQTT account ${this.accountId}: ${command}`);
      return;
    }

    const failure = await this.carryOut(controls, command).catch(
      (error: unknown) =>
        error instanceof Error ? error.message : String(error),
    );
    if (failure) {
      logger.warn(
        `MQTT account ${this.accountId}: ${command.key} on device ${command.deviceId} failed: ${failure}`,
      );
      return;
    }
    const changed: RecordChangedEvent = { timestamp: new Date() };
    eventBus.publish('record.changed', changed);
  }

  /** Why the command did not land, or null once the device has it. */
  private async carryOut(
    controls: DeviceCommands,
    command: MqttCommand,
  ): Promise<string | null> {
    const result =
      command.kind === 'setting'
        ? await controls.applySettings(command.deviceId, {
            [command.key]: command.value,
          })
        : await controls.runAction(command.deviceId, command.key, command.args);
    if (!result.ok) {
      return 'message' in result ? result.message : result.reason;
    }
    const settlements =
      command.kind === 'setting' ? Object.values(result.value) : [result.value];
    for (const settlement of settlements) {
      if (settlement.status === 'failed') {
        return settlement.message ?? settlement.reason;
      }
    }
    return null;
  }

  /**
   * The will only speaks for a connection that drops, so a shutdown says
   * `offline` itself before hanging up.
   */
  async shutdown(): Promise<void> {
    const client = this.client;
    this.client = null;
    this.connectedListeners.clear();
    if (!client) return;
    const availability = this.transport?.availability.topic;
    if (client.connected && availability) {
      await this.announceOffline(client, availability);
    }
    await endClient(client);
  }

  /**
   * Waits for the broker's acknowledgement, because the forced close that
   * follows drops whatever is still in the socket. Bounded: a broker that has
   * stopped answering sends the will instead.
   */
  private async announceOffline(
    client: MqttClient,
    availability: string,
  ): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const gaveUp = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, OFFLINE_ANNOUNCE_TIMEOUT_MS);
    });
    const acknowledged = client
      .publishAsync(availability, MQTT_AVAILABILITY_OFFLINE, {
        qos: 1,
        retain: true,
      })
      .then(
        () => undefined,
        () => undefined,
      );
    await Promise.race([acknowledged, gaveUp]);
    clearTimeout(timer);
  }

  mqttTransport(): MqttTransport | undefined {
    return this.transport;
  }

  /** Rejects while the broker is not connected; nothing is queued for later. */
  async publish(
    topic: string,
    payload: string | Buffer,
    options: MqttPublishOptions = {},
  ): Promise<void> {
    const client = this.client;
    if (!client?.connected) {
      throw new Error(`MQTT account ${this.accountId} is not connected`);
    }
    await client.publishAsync(topic, payload, {
      qos: options.qos ?? 0,
      retain: options.retain ?? false,
    });
  }

  onConnected(listener: () => void): () => void {
    this.connectedListeners.add(listener);
    if (this.client?.connected) listener();
    return () => {
      this.connectedListeners.delete(listener);
    };
  }

  /** The user's fixed id when they set one; otherwise the one minted for this account. */
  private async ensureClientId(): Promise<string> {
    if (this.config.client_id) return this.config.client_id;
    if (this.runtime.client_id) return this.runtime.client_id;

    this.runtime.client_id = mintMqttClientId('cat-health');
    await this.deps.db
      .updateTable('provider_account')
      .set({ runtime_state: { ...this.runtime } })
      .where('id', '=', this.accountId)
      .execute();
    return this.runtime.client_id;
  }

  async discoverDevices(): Promise<DiscoveredDevice[]> {
    return [];
  }

  instantiateDeviceController(device: Device): DeviceController {
    throw new Error(
      `Unsupported device type for MQTT provider: ${device.type}`,
    );
  }
}
