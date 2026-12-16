import type { Kysely } from 'kysely';
import type {
  DeviceSignal,
  DeviceStatus,
  DeviceType,
  EventType,
  GetProviderRemotePetsResponseDTO,
  ProviderAccountHealthDTO,
  LiveFeedSessionDTO,
  PostLiveFeedSignalBodyDTO,
  PostLiveFeedSignalResponseDTO,
  ProviderCapabilities,
  ProviderCategory,
} from 'shared';
import type { Database } from '../../database/index.ts';
import type { Device } from '../../database/types/DeviceTable.ts';
import type { ProviderAccount } from '../../database/types/ProviderAccountTable.ts';
import type { MediaManager, PendingMedia } from '../media/MediaManager.ts';
import type { CameraView } from './cameraPreview/cameraView.ts';
import type { DevicePresence } from './DevicePresence.ts';
import type { ControlSurface } from './control/types.ts';
import type { DeviceControl } from './control/DeviceControl.ts';
import type { EventBus } from './EventBus.ts';
import type { RetryPolicy } from './providerFailure.ts';

export type { Device, ProviderAccount };

/** Hands over its whole frame; how a device shows it is `orientFrame`'s. */
export interface Camera extends DeviceController {
  getSnapshotBuffer(): Promise<Buffer | undefined>;
}

export type RecordingResult =
  | { type: 'local'; pendingMedia: PendingMedia; mimeType: string }
  | {
      type: 'remote';
      url: string;
      provider: string;
      externalId?: string;
      mimeType: string;
    };

export interface LiveStreamCapable extends DeviceController {
  /** Whether this device, as configured, has video to stream. */
  hasLiveFeed(): boolean;
  getLiveFeedSession(): Promise<LiveFeedSessionDTO | null>;
  stopLiveFeed(): Promise<void>;
  exchangeLiveFeedSignal(
    request: PostLiveFeedSignalBodyDTO,
  ): Promise<PostLiveFeedSignalResponseDTO | null>;
}

export interface RecordingSource extends DeviceController {
  fetchRecording(options: {
    startTime: Date;
    endTime: Date;
    eventType: EventType;
    transforms?: CameraView;
  }): Promise<RecordingResult>;
}

export interface DeviceDirectory {
  instantiateController(
    deviceId: number,
  ): Promise<DeviceController | undefined>;
}

/**
 * How a running account manager says its remote is gone. The integration
 * manager then tears the account down and owns bringing it back, so a provider
 * never backs off its own pollers.
 */
export interface AccountHealthReporter {
  fail(error: unknown): void;
}

export interface MqttPublishOptions {
  retain?: boolean;
  qos?: 0 | 1;
}

/**
 * A broker connection another account publishes over. The borrower keeps
 * everything it sends under `topicRoot`, which the owner holds off the bus,
 * and points whatever it announces at `availability` so that it goes
 * unavailable with the connection.
 */
export interface MqttTransport {
  /** Unique per installation on a shared broker. */
  readonly topicPrefix: string;
  readonly topicRoot: string;
  /** Retained by the owner; `offline` is also the connection's will. */
  readonly availability: { topic: string; online: string; offline: string };
  readonly connected: boolean;
  /** Rejects while the broker is not connected; nothing is queued for later. */
  publish(
    topic: string,
    payload: string | Buffer,
    options?: MqttPublishOptions,
  ): Promise<void>;
  /**
   * Runs `listener` once the broker has acknowledged the connection, at once
   * when it already has. Returns the unsubscribe.
   */
  onConnected(listener: () => void): () => void;
  /** Present only while the connection's account carries out commands. */
  readonly commands?: MqttCommandTopics;
}

/**
 * Where a device's setting or action takes commands. Null for a key that
 * cannot be written into a topic.
 */
export interface MqttCommandTopics {
  setting(deviceId: number, key: string): string | null;
  action(deviceId: number, key: string): string | null;
}

/** The write side of devices as an account sees it; `DeviceControl` is the one implementation. */
export type DeviceCommands = Pick<
  DeviceControl,
  'view' | 'applySettings' | 'runAction'
>;

/** How an account reaches another one it was configured to work through. */
export interface AccountDirectory {
  /** The manager currently running for the account, if one is. */
  getAccountManager(accountId: number): AccountManager | undefined;
}

export interface ProviderDeps {
  db: Kysely<Database>;
  eventBus: EventBus;
  mediaManager: MediaManager;
  directory: DeviceDirectory;
  accounts: AccountDirectory;
  presence: DevicePresence;
  // scheduler: Scheduler; // Not implemented yet, skipping for now
  logger: Console; // Using console for now
  /**
   * Write-through for a successful live snapshot. Preview cache peeks this;
   * getSnapshotBuffer itself always hits the camera.
   */
  onSnapshotBuffer?: (deviceId: number, buffer: Buffer) => void;
  /** What a device's camera shows, for whoever passes it on. */
  cameraFrames?: CameraFrameSource;
  /** Reads and writes device controls for accounts that relay them. */
  controls?: DeviceCommands;
}

export interface CameraFrameSource {
  /**
   * Each listed device's current frame as a JPEG, cropped and turned the way
   * the app shows it, longest edge at most `maxEdgePx`. Devices with no
   * camera are left out.
   */
  frames(
    deviceIds: readonly number[],
    maxEdgePx: number,
  ): Promise<Map<number, Buffer>>;
}

/** What one account manager is built with: the shared deps, plus its own line back. */
export interface AccountDeps extends ProviderDeps {
  /** Bound to this manager; inert once it has been replaced. */
  health: AccountHealthReporter;
}

export interface DeviceController {
  readonly deviceId: number;

  connect(): Promise<void>;
  disconnect(): Promise<void>;
  getStatus(): DeviceStatus;
  getState?(): Record<string, unknown>;
  /**
   * Device health, normalized away from vendor field names. Read from state
   * already in memory, so it stays synchronous and safe to call per row on the
   * devices list. Counters that need the event log are derived outside the
   * controller.
   */
  getSignals?(): DeviceSignal[];
  /**
   * What can be written to the device, and how. Absent, or undefined, while
   * the device offers nothing writable. Only `DeviceControl` calls it.
   */
  controls?(): ControlSurface | undefined;
}

export function isRecordingSource(
  controller: DeviceController,
): controller is RecordingSource {
  return (
    'fetchRecording' in controller &&
    typeof controller.fetchRecording === 'function'
  );
}

export function isCamera(controller: DeviceController): controller is Camera {
  return (
    'getSnapshotBuffer' in controller &&
    typeof controller.getSnapshotBuffer === 'function'
  );
}

export function isLiveStreamCapable(
  controller: DeviceController,
): controller is LiveStreamCapable {
  return (
    'hasLiveFeed' in controller &&
    typeof controller.hasLiveFeed === 'function' &&
    'getLiveFeedSession' in controller &&
    typeof controller.getLiveFeedSession === 'function' &&
    'stopLiveFeed' in controller &&
    typeof controller.stopLiveFeed === 'function' &&
    'exchangeLiveFeedSignal' in controller &&
    typeof controller.exchangeLiveFeedSignal === 'function'
  );
}

export interface DiscoveredDevice {
  externalId: string;
  name: string;
  modelName?: string;
  type?: DeviceType;
  config: Record<string, unknown>;
  supported?: boolean;
}

export interface AccountManager {
  readonly accountId: number;

  initialize(): Promise<void>;
  shutdown(): Promise<void>;

  discoverDevices(): Promise<DiscoveredDevice[]>;
  instantiateDeviceController(device: Device): DeviceController;
  /** Teardown and clear cached controller for a device (e.g. after config update). */
  invalidateDeviceController?(deviceId: number): Promise<void>;
  /**
   * Probe the proposed config before it is written. Register and config PATCH
   * both call this; throw to reject the write with 400.
   */
  validateDeviceConfig?(device: {
    type: DeviceType;
    config: unknown;
  }): Promise<void>;
  listRemotePets?(): Promise<GetProviderRemotePetsResponseDTO>;
  onDeviceRegistered?(device: Device): Promise<void>;
  /**
   * The connection this account lends out, once it has one. A new manager is
   * built at every restart, so a borrower asks again instead of keeping what
   * it was given.
   */
  mqttTransport?(): MqttTransport | undefined;
}

export interface DeviceProvider {
  readonly name: string;
  readonly internal?: boolean;
  readonly category: ProviderCategory;
  readonly capabilities: ProviderCapabilities;
  /** Backoff for this provider's accounts; `DEFAULT_RETRY_POLICY` when absent. */
  readonly retryPolicy?: RetryPolicy;

  createAccountManager(
    account: ProviderAccount,
    deps: AccountDeps,
  ): AccountManager;
  validateAccountConfig(config: unknown): boolean;
  /**
   * An account config as a client sent it, in the shape this provider stores:
   * credentials written into a URL move to the fields that hold them, or the
   * config is refused with a 400 where the provider cannot use them. Runs
   * before stored secrets are merged in, so what the client sent wins.
   */
  normalizeAccountConfig?(
    config: Record<string, unknown>,
  ): Record<string, unknown>;
  /** The product a registered device is, as its maker names it; omit when the config does not say. */
  deviceModel?(device: { type: DeviceType; config: unknown }): string | null;
  /** The same as `normalizeAccountConfig`, for a device config of this provider. */
  normalizeDeviceConfig?(device: {
    type: DeviceType;
    config: Record<string, unknown>;
  }): Record<string, unknown>;
  /**
   * Try the config against the remote before it is written. Account create
   * and config PATCH both call this; throw with a user-facing message to
   * reject the write with 400. Omit when the provider has nothing to reach
   * (ESPHome accounts hold no credentials of their own).
   */
  probeAccountConfig?(config: unknown): Promise<void>;
  /**
   * Decide which provider-managed runtime state survives a config edit.
   *
   * Runtime state is derived from config, so a config change can invalidate it
   * — e.g. changing SurePet credentials makes a cached bearer token useless.
   * Only the provider knows which of its config keys matter, so the generic
   * account route delegates here rather than inspecting vendor field names.
   *
   * Return the runtime state to persist. Omit the method to keep it unchanged.
   */
  reconcileRuntimeState?(args: {
    previousConfig: unknown;
    nextConfig: unknown;
    runtimeState: unknown;
  }): Record<string, unknown>;
  /**
   * Veto a config edit the provider cannot honour for an already-wired account.
   *
   * Some config keys select *which* remote account is being talked to, so
   * changing them silently invalidates the `device.external_id`s already
   * persisted for this account (they name objects in the old remote account).
   * Only the provider knows which of its keys are identity-bearing, so the
   * generic route delegates here instead of inspecting vendor field names.
   *
   * Return a user-facing reason to refuse the PATCH with 400, or `null` to
   * allow it. Omit the method to always allow.
   */
  validateAccountConfigChange?(args: {
    previousConfig: unknown;
    nextConfig: unknown;
    registeredDeviceCount: number;
  }): string | null;
  /**
   * Take back everything the account left at its destination, and return the
   * runtime state to persist once it is gone. Works from the stored row, with
   * no manager running: it is asked of an account that is switched off.
   */
  withdrawPublished?(
    account: ProviderAccount,
    deps: ProviderDeps,
  ): Promise<Record<string, unknown>>;
}

export type ProviderListing = {
  name: string;
  internal: boolean;
  category: ProviderCategory;
  capabilities: ProviderCapabilities;
};

/** Route-facing slice of IntegrationManager (device routes + tests). */
export interface DeviceIntegrationContext {
  getPresence(): DevicePresence;
  getProviders(): ProviderListing[];
  /** False when the provider is unregistered or rejects the config. */
  validateAccountConfig(providerName: string, config: unknown): boolean;
  /** See DeviceProvider.normalizeAccountConfig; the config as sent when the provider has none. */
  normalizeAccountConfig(
    providerName: string,
    config: Record<string, unknown>,
  ): Record<string, unknown>;
  /** See DeviceProvider.normalizeDeviceConfig; the config as sent when the provider has none. */
  normalizeDeviceConfig(
    providerName: string,
    device: { type: DeviceType; config: Record<string, unknown> },
  ): Record<string, unknown>;
  /** See DeviceProvider.deviceModel; `null` when the provider has none. */
  deviceModel(
    providerName: string,
    device: { type: DeviceType; config: unknown },
  ): string | null;
  /** Rejects with the provider's reason when the remote refuses the config. */
  probeAccountConfig(providerName: string, config: unknown): Promise<void>;
  /** Runtime state to keep after a config edit. See DeviceProvider.reconcileRuntimeState. */
  reconcileRuntimeState(
    providerName: string,
    args: {
      previousConfig: unknown;
      nextConfig: unknown;
      runtimeState: unknown;
    },
  ): Record<string, unknown>;
  /**
   * Reason to reject a config edit, or null when it is allowed.
   * See DeviceProvider.validateAccountConfigChange.
   */
  validateAccountConfigChange(
    accountId: number,
    providerName: string,
    args: { previousConfig: unknown; nextConfig: unknown },
  ): Promise<string | null>;
  initializeAccount(accountId: number): Promise<void>;
  /** See IntegrationManager.withdrawPublished. */
  withdrawPublished(account: ProviderAccount): Promise<boolean>;
  /** `null` for an account that is not running. See IntegrationManager. */
  getAccountHealth(accountId: number): ProviderAccountHealthDTO | null;
  getAccountManager(accountId: number): AccountManager | undefined;
  instantiateDeviceController(device: Device): DeviceController | undefined;
  invalidateDeviceController(deviceId: number): Promise<void>;
  reconcileDeviceController(deviceId: number): Promise<void>;
  instantiateController(
    deviceId: number,
  ): Promise<DeviceController | undefined>;
  resolveLiveController(deviceId: number): Promise<LiveControllerResult>;
  /** See IntegrationManager.onControllerRetired. */
  onControllerRetired(listener: (deviceId: number) => void): () => void;
}

/** Why a route asking for a working controller cannot have one. */
export type LiveControllerFailure = 'missing' | 'disabled' | 'unavailable';

export type LiveControllerResult =
  | { ok: true; controller: DeviceController }
  | { ok: false; reason: LiveControllerFailure };
