import type {
  HomeAssistantAccountConfig,
  HomeAssistantRuntimeState,
} from 'shared';
import { loadDeviceStatuses } from '../../deviceStatus.ts';
import type {
  AccountDeps,
  AccountManager,
  Device,
  DeviceController,
  DiscoveredDevice,
  MqttTransport,
  ProviderAccount,
} from '../../types.ts';
import { resolveBrokerTransport } from './brokerTransport.ts';
import {
  discoveryPrefixOf,
  parseHomeAssistantConfig,
  parseHomeAssistantRuntime,
} from './homeAssistantConfig.ts';
import {
  HomeAssistantPublisher,
  withdrawAnnounced,
} from './HomeAssistantPublisher.ts';
import { haNamespace, type HaTopicSpace } from './topics.ts';

export function topicSpaceFor(
  transport: MqttTransport,
  config: HomeAssistantAccountConfig,
  accountId: number,
): HaTopicSpace {
  return {
    root: transport.topicRoot,
    namespace: haNamespace(transport.topicPrefix),
    discoveryPrefix: discoveryPrefixOf(config),
    accountId,
  };
}

/**
 * Publishes the household to Home Assistant over the broker account its
 * config names. It owns no devices and no connection: it borrows the
 * broker's, and a start that cannot have it fails, so the account's health
 * and backoff say why and try again.
 */
export class HomeAssistantAccountManager implements AccountManager {
  readonly accountId: number;
  private readonly config: HomeAssistantAccountConfig;
  private readonly runtime: HomeAssistantRuntimeState;
  private readonly deps: AccountDeps;
  private publisher: HomeAssistantPublisher | undefined;

  constructor(account: ProviderAccount, deps: AccountDeps) {
    this.accountId = account.id;
    this.deps = deps;
    const config = parseHomeAssistantConfig(account.config);
    if (!config) {
      throw new Error('Home Assistant account config must name a broker');
    }
    this.config = config;
    this.runtime = parseHomeAssistantRuntime(account.runtime_state);
  }

  async initialize(): Promise<void> {
    const { db, accounts, eventBus } = this.deps;
    const brokerId = this.config.via.account_id;
    const transport = await resolveBrokerTransport(db, accounts, brokerId);

    const publisher = new HomeAssistantPublisher({
      db,
      eventBus,
      transport,
      space: topicSpaceFor(transport, this.config, this.accountId),
      selection: this.config.publishing,
      announced: await this.announcedOn(brokerId),
      loadDevices: () => this.loadDevices(transport),
      cameraFrames: this.deps.cameraFrames,
      saveAnnounced: (announced) =>
        this.saveRuntime({ announced, announced_via: brokerId }),
      onFailure: (error) => this.deps.health.fail(error),
    });
    this.publisher = publisher;
    await publisher.start();
  }

  async shutdown(): Promise<void> {
    const publisher = this.publisher;
    this.publisher = undefined;
    await publisher?.stop();
  }

  /**
   * What an earlier run left on this broker. A ledger written through another
   * broker is withdrawn there when that broker can still be reached, and
   * otherwise forgotten: nothing here can clear a broker it cannot talk to.
   */
  private async announcedOn(
    brokerId: number,
  ): Promise<NonNullable<HomeAssistantRuntimeState['announced']>> {
    const announced = this.runtime.announced ?? {};
    const previous = this.runtime.announced_via;
    if (previous === undefined || previous === brokerId) return announced;

    const old = this.deps.accounts
      .getAccountManager(previous)
      ?.mqttTransport?.();
    if (old?.connected) {
      await withdrawAnnounced(old, announced).catch((error: unknown) => {
        this.deps.logger.warn(
          `Home Assistant account ${this.accountId} could not clear its previous broker:`,
          error,
        );
      });
    }
    return {};
  }

  /** Controls are read only while the broker carries commands, since nothing else uses them. */
  private async loadDevices(transport: MqttTransport) {
    const { db, accounts, presence, logger, controls } = this.deps;
    return loadDeviceStatuses(db, {
      presence,
      viewControls:
        transport.commands && controls
          ? (controller) => controls.view(controller)
          : undefined,
      getController: (device) =>
        accounts
          .getAccountManager(device.provider_account_id)
          ?.instantiateDeviceController(device),
      now: Date.now(),
      onControllerError: (deviceId, error) => {
        logger.warn(`Device ${deviceId} signals unavailable:`, error);
      },
    });
  }

  private async saveRuntime(state: HomeAssistantRuntimeState): Promise<void> {
    await this.deps.db
      .updateTable('provider_account')
      .set({ runtime_state: { ...state } })
      .where('id', '=', this.accountId)
      .execute();
  }

  async discoverDevices(): Promise<DiscoveredDevice[]> {
    return [];
  }

  instantiateDeviceController(device: Device): DeviceController {
    throw new Error(
      `The Home Assistant provider owns no devices: ${device.type}`,
    );
  }
}
