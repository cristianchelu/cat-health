import type {
  GetProviderRemotePetsResponseDTO,
  ProviderRemotePet,
} from 'shared';
import {
  IotMqttListener,
  isCameraFeeder,
  isCameraLitter,
  PetKitClient,
  type PetKitCloudDevice,
  type LiveFramePeer,
} from '../../../../lib/petkit/index.ts';
import type { IotMqttListenerOptions } from '../../../../lib/petkit/mqtt/iotMqttListener.ts';
import { ResponseShapeError } from '../../../../lib/responseShape.ts';
import { getLitterboxCandidateWeights } from '../esphome/analyzeLitterboxUse.ts';
import type {
  AccountManager,
  DeviceController,
  DiscoveredDevice,
  AccountDeps,
  Device,
  ProviderAccount,
} from '../../types.ts';
import { ActivityBridge } from './ActivityBridge.ts';
import {
  PETKIT_MQTT_REFRESH_DEBOUNCE_MS,
  PETKIT_STATE_POLL_INTERVAL_MS,
  PETKIT_STATE_POLL_INTERVAL_NO_MQTT_MS,
  petKitPassportOverride,
} from './constants.ts';
import {
  parsePetKitDeviceConfig,
  toPetKitCloudDevice,
  tryParsePetKitDeviceConfig,
} from './deviceConfig.ts';
import { FeederController } from './FeederController.ts';
import type { PetKitFeederWriter } from './feederControls.ts';
import { LitterController } from './LitterController.ts';
import { PetKitLiveFeedManager } from './PetKitLiveFeedManager.ts';
import { PetKitIngestCoordinator } from './PetKitIngestCoordinator.ts';
import { PetKitSessionStore } from './PetKitSessionStore.ts';
import { mapPetKitCloudDeviceToDiscovery } from './discovery.ts';

export interface PetKitAccountManagerOptions {
  client?: PetKitClient;
  createMqttListener?: (options: IotMqttListenerOptions) => IotMqttListener;
  /**
   * When set, snapshots try a live frame from a short WebRTC session before
   * the cloud's image. The provider leaves it unset: on a small host, decoding
   * video for every snapshot costs more than the image is worth, and live
   * video is for the viewer someone opens.
   */
  createLiveFramePeer?: () => LiveFramePeer;
}

export class PetKitAccountManager implements AccountManager {
  readonly accountId: number;
  private deps: AccountDeps;
  private readonly session: PetKitSessionStore;
  private readonly createMqttListener: (
    options: IotMqttListenerOptions,
  ) => IotMqttListener;
  private readonly createLiveFramePeer?: () => LiveFramePeer;

  private mqttListener: IotMqttListener | null = null;
  private readonly activityBridge: ActivityBridge;
  private readonly controllers = new Map<number, DeviceController>();
  private readonly cloudDevices = new Map<number, PetKitCloudDevice>();
  private statePollTimer: ReturnType<typeof setInterval> | null = null;
  private refreshInProgress = false;
  private refreshRerunRequested = false;
  private readonly liveFeed: PetKitLiveFeedManager;
  private readonly ingest: PetKitIngestCoordinator;

  constructor(
    account: ProviderAccount,
    deps: AccountDeps,
    options?: PetKitAccountManagerOptions,
  ) {
    this.deps = deps;
    this.accountId = account.id;
    this.createMqttListener =
      options?.createMqttListener ??
      ((listenerOptions) => new IotMqttListener(listenerOptions));
    this.createLiveFramePeer = options?.createLiveFramePeer;
    this.activityBridge = new ActivityBridge(deps.eventBus);
    this.session = new PetKitSessionStore({
      db: deps.db,
      accountId: account.id,
      config: account.config,
      runtimeState: account.runtime_state,
      clientOverride: options?.client,
      onItemSkipped: (skipped) =>
        deps.logger.warn(
          `${skipped.request}: skipped an item at ${skipped.path} (${skipped.detail})`,
        ),
    });
    this.liveFeed = new PetKitLiveFeedManager({
      getClient: () => this.session.ensureClient(),
      getCloudDevice: (deviceId) => this.cloudDevices.get(deviceId),
      createLiveFramePeer: this.createLiveFramePeer,
    });
    this.ingest = new PetKitIngestCoordinator({
      deps,
      activityBridge: this.activityBridge,
      getAccountConfig: () => this.session.getConfig(),
      getSync: () => this.session.getSync(),
      persistCursor: (kind, externalId, next) =>
        this.session.persistCursor(kind, externalId, next),
    });
  }

  async initialize(): Promise<void> {
    const passportUrl = petKitPassportOverride();
    if (passportUrl) {
      this.deps.logger.warn(
        `PetKit account ${this.accountId} talks to ${passportUrl}, not the PetKit cloud`,
      );
    }
    await this.session.reloadPetLinksFromDb();

    const devices = await this.deps.db
      .selectFrom('device')
      .selectAll()
      .where('provider_account_id', '=', this.accountId)
      .where('enabled', '=', 1)
      .execute();

    for (const device of devices) {
      try {
        const controller = this.instantiateDeviceController(device);
        await controller.connect();
        this.deps.logger.log(`Initialized PetKit device: ${device.name}`);
      } catch (error) {
        this.deps.logger.error(
          `Failed to initialize PetKit device ${device.name}:`,
          error,
        );
      }
    }

    await this.refreshAllDevices().catch((error) => {
      this.reportRefreshFailure('PetKit initial device refresh failed:', error);
    });

    await this.startMqttListener().catch((error) => {
      this.deps.logger.error('PetKit MQTT listener failed to start:', error);
    });

    this.scheduleStatePolling();
  }

  async shutdown(): Promise<void> {
    if (this.statePollTimer) {
      clearInterval(this.statePollTimer);
      this.statePollTimer = null;
    }

    if (this.mqttListener) {
      await this.mqttListener.stop();
      this.mqttListener = null;
    }

    for (const controller of this.controllers.values()) {
      await controller.disconnect();
    }
    await this.liveFeed.shutdown();
    this.controllers.clear();
    this.cloudDevices.clear();
    this.session.retire();
  }

  async invalidateDeviceController(deviceId: number): Promise<void> {
    const device = await this.deps.db
      .selectFrom('device')
      .selectAll()
      .where('id', '=', deviceId)
      .executeTakeFirst();

    // A device removed or disabled loses its controller, cloud-device cache,
    // live feed and activity-bridge session together, so nothing is orphaned.
    if (!device || device.enabled !== 1) {
      await this.teardownDevice(deviceId);
      return;
    }

    const config = parsePetKitDeviceConfig(device.config);
    this.cloudDevices.set(deviceId, toPetKitCloudDevice(device, config));

    const controller = this.controllers.get(deviceId);
    if (
      controller instanceof LitterController ||
      controller instanceof FeederController
    ) {
      controller.updateDevice(device);
    }
  }

  private async teardownDevice(deviceId: number): Promise<void> {
    const controller = this.controllers.get(deviceId);
    if (controller) {
      await controller.disconnect();
      this.controllers.delete(deviceId);
    }
    this.cloudDevices.delete(deviceId);
    this.activityBridge.clearDevice(deviceId);
    await this.liveFeed.stopLiveFeed(deviceId).catch(() => {});
  }

  async discoverDevices(): Promise<DiscoveredDevice[]> {
    const client = await this.session.ensureClient();
    await client.getAccountData();

    try {
      await client.getDeviceModels();
    } catch (error) {
      this.deps.logger.warn('PetKit device catalog unavailable:', error);
    }

    const catalog = client.availableDeviceModels;
    return client
      .listDevices()
      .map((device) => mapPetKitCloudDeviceToDiscovery(device, catalog));
  }

  async listRemotePets(): Promise<GetProviderRemotePetsResponseDTO> {
    const client = await this.session.ensureClient();
    await client.getAccountData();

    return client.listPets().map(
      (pet): ProviderRemotePet => ({
        external_id: String(pet.petId),
        name: pet.petName ?? null,
      }),
    );
  }

  async onDeviceRegistered(device: Device): Promise<void> {
    const controller = this.instantiateDeviceController(device);
    await controller.connect();

    // Registration must survive cloud downtime: the device row is already
    // inserted, so log and bail — the next poll picks the device up.
    let client: PetKitClient;
    let localPetWeights: ReadonlyMap<number, number>;
    try {
      client = await this.session.ensureClient();
      await this.session.reloadPetLinksFromDb();
      localPetWeights = await this.loadLocalPetWeights();
    } catch (error) {
      this.deps.logger.error(
        `PetKit initial sync failed for newly registered device ${device.name}:`,
        error,
      );
      return;
    }

    await this.refreshDevice(device, client, localPetWeights).catch((error) => {
      this.reportRefreshFailure(
        `PetKit refresh failed for newly registered device ${device.name}:`,
        error,
      );
    });
  }

  instantiateDeviceController(device: Device): DeviceController {
    const existing = this.controllers.get(device.id);
    if (existing) return existing;

    const config = parsePetKitDeviceConfig(device.config);
    this.cloudDevices.set(device.id, toPetKitCloudDevice(device, config));

    let controller: DeviceController;
    const liveFeedOptions = { liveFeedDelegate: this.liveFeed };
    if (device.type === 'litterbox') {
      controller = new LitterController(device, this.deps, liveFeedOptions);
    } else if (device.type === 'feeder') {
      controller = new FeederController(device, this.deps, {
        ...liveFeedOptions,
        writer: this.feederWriter(device.id),
      });
    } else {
      throw new Error(
        `Unsupported device type for PetKit provider: ${device.type}`,
      );
    }

    this.controllers.set(device.id, controller);
    return controller;
  }

  /** One feeder's writes, against whatever the cloud knows it as when they run. */
  private feederWriter(deviceId: number): PetKitFeederWriter {
    return {
      markFoodAdded: async (hoppers) => {
        const cloudDevice = this.cloudDevices.get(deviceId);
        if (!cloudDevice) throw new Error(`PetKit device ${deviceId} is gone`);
        const client = await this.session.ensureClient();
        await client.markFoodAdded(cloudDevice, hoppers);
      },
      refresh: async () => {
        const device = await this.deps.db
          .selectFrom('device')
          .selectAll()
          .where('id', '=', deviceId)
          .executeTakeFirst();
        if (!device) return;
        const client = await this.session.ensureClient();
        await this.refreshDevice(
          device,
          client,
          await this.loadLocalPetWeights(),
        );
      },
    };
  }

  async validateDeviceConfig(device: {
    type: string;
    config: unknown;
  }): Promise<void> {
    if (device.type !== 'litterbox' && device.type !== 'feeder') {
      throw new Error(
        'PetKit provider only supports litterbox and feeder devices',
      );
    }

    const config = tryParsePetKitDeviceConfig(device.config);
    if (!config) {
      throw new Error('Invalid PetKit device configuration');
    }

    const deviceType = config.device_type.toLowerCase();
    if (device.type === 'litterbox' && !isCameraLitter(deviceType)) {
      throw new Error(`Unsupported PetKit litter model: ${deviceType}`);
    }
    if (device.type === 'feeder' && !isCameraFeeder(deviceType)) {
      throw new Error(`Unsupported PetKit feeder model: ${deviceType}`);
    }
  }

  /**
   * A reply whose shape no longer matches what the code reads is the
   * account's, not one device's: account health takes it at once. Anything
   * else is logged, and the next refresh tries again.
   */
  private reportRefreshFailure(message: string, error: unknown): void {
    if (error instanceof ResponseShapeError) {
      this.deps.health.fail(error);
      return;
    }
    this.deps.logger.error(message, error);
  }

  private async startMqttListener(): Promise<void> {
    if (this.mqttListener) return;

    const client = await this.session.ensureClient();
    let iotConfig;
    try {
      iotConfig = await client.getIotMqttConfig();
    } catch (error) {
      this.deps.logger.warn('PetKit MQTT config unavailable:', error);
      return;
    }

    const listener = this.createMqttListener({
      iotConfig,
      refreshDebounceMs: PETKIT_MQTT_REFRESH_DEBOUNCE_MS,
      onRefresh: () => {
        void this.refreshAllDevices().catch((error) => {
          this.reportRefreshFailure(
            'PetKit MQTT-triggered refresh failed:',
            error,
          );
        });
      },
      // start() resolves before the broker acks, so the interval picked below
      // would otherwise be based on 'connecting' forever; likewise a later MQTT
      // death must tighten the cadence again.
      onStatusChange: () => {
        this.scheduleStatePolling();
      },
    });

    await listener.start();
    this.mqttListener = listener;
    this.scheduleStatePolling();
  }

  private scheduleStatePolling(): void {
    if (this.statePollTimer) {
      clearInterval(this.statePollTimer);
    }

    const interval =
      this.mqttListener?.getConnectionStatus() === 'connected'
        ? PETKIT_STATE_POLL_INTERVAL_MS
        : PETKIT_STATE_POLL_INTERVAL_NO_MQTT_MS;

    this.statePollTimer = setInterval(() => {
      void this.refreshAllDevices().catch((error) => {
        this.reportRefreshFailure('PetKit scheduled refresh failed:', error);
      });
    }, interval);
  }

  private async refreshAllDevices(): Promise<void> {
    // Rerun latch: a refresh requested mid-refresh (e.g. MQTT-triggered) runs
    // once more after the current pass instead of being dropped for up to a
    // full poll interval.
    if (this.refreshInProgress) {
      this.refreshRerunRequested = true;
      return;
    }
    this.refreshInProgress = true;

    try {
      const client = await this.session.ensureClient();
      // Account-global inputs — load once per refresh, not once per device.
      await this.session.reloadPetLinksFromDb();
      const localPetWeights = await this.loadLocalPetWeights();

      const devices = await this.deps.db
        .selectFrom('device')
        .selectAll()
        .where('provider_account_id', '=', this.accountId)
        .where('enabled', '=', 1)
        .execute();

      for (const device of devices) {
        await this.refreshDevice(device, client, localPetWeights).catch(
          (error) => {
            this.reportRefreshFailure(
              `PetKit refresh failed for device ${device.name}:`,
              error,
            );
          },
        );
      }
    } finally {
      this.refreshInProgress = false;
      if (this.refreshRerunRequested) {
        this.refreshRerunRequested = false;
        await this.refreshAllDevices();
      }
    }
  }

  private async refreshDevice(
    device: Device,
    client: PetKitClient,
    localPetWeights: ReadonlyMap<number, number>,
  ): Promise<void> {
    const controller = this.controllers.get(device.id);
    const cloudDevice = this.cloudDevices.get(device.id);
    if (!controller || !cloudDevice) return;

    if (controller instanceof LitterController) {
      const detail = await client.getLitter(cloudDevice);
      controller.updateFromCloud(detail);
      this.activityBridge.updateLitterState(device.id, detail.state);

      const graph = await client.getLitterPetOutGraph(cloudDevice);
      await this.ingest.pollLitterSessionIdentity(
        device.id,
        graph,
        localPetWeights,
      );

      const visitRecords = await client.getLitterVisitRecords(cloudDevice);
      this.ingest.updateLitterSnapshotCandidate(
        controller,
        cloudDevice,
        client,
        visitRecords,
        graph,
      );
      await this.ingest.ingestLitterRecords(
        device,
        graph,
        visitRecords,
        localPetWeights,
      );
      return;
    }

    if (controller instanceof FeederController) {
      const detail = await client.getFeeder(cloudDevice);
      controller.updateFromCloud(detail);
      this.activityBridge.updateFeederState(device.id, detail.state);

      const { eatRecords, dispenseRecords, mediaRecords } =
        await client.getFeederRecords(cloudDevice);
      this.ingest.updateFeederSnapshotCandidate(
        controller,
        cloudDevice,
        client,
        mediaRecords,
      );
      await this.ingest.pollFeederSessionIdentity(
        device.id,
        eatRecords,
        localPetWeights,
      );
      await this.ingest.ingestFeedRecords(
        device,
        eatRecords,
        dispenseRecords,
        localPetWeights,
      );
    }
  }

  private async loadLocalPetWeights(): Promise<Map<number, number>> {
    return getLitterboxCandidateWeights(this.deps.db, new Date());
  }
}
