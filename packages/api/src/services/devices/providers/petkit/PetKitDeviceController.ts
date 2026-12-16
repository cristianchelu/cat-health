import {
  DEVICE_SIGNAL_KEYS,
  requireWithSchema,
  type DeviceSignal,
  type DeviceStatus,
  type PetKitDeviceState,
  PetKitDeviceConfigSchema,
} from 'shared';
import type {
  LiveFeedSessionDTO,
  LiveFeedSignalRequestDTO,
  LiveFeedSignalResponseDTO,
  PetKitDeviceConfig,
} from 'shared';
import type {
  Camera,
  DeviceController,
  Device,
  LiveStreamCapable,
  ProviderDeps,
} from '../../types.ts';
import { statusSignal, timestampSignal } from '../../signalBuilders.ts';
import type { PetKitSnapshotCandidate } from './snapshotCandidate.ts';
import type { PetKitLiveFeedDelegate } from './liveFeedDelegate.ts';
import { getPetKitSnapshotBufferWithLiveFallback } from './liveSnapshot.ts';

/**
 * Shared PetKit controller plumbing (presence, snapshot, live-feed delegation).
 * Subclasses supply only the device-family specifics: the config label, the
 * camera-model check, and how the wire state is shaped from cloud detail.
 */
export abstract class PetKitDeviceController<TState>
  implements DeviceController, Camera, LiveStreamCapable
{
  readonly deviceId: number;
  protected device: Device;
  protected readonly deps: ProviderDeps;
  protected config: PetKitDeviceConfig;
  protected status: DeviceStatus = 'unknown';
  protected wireState: PetKitDeviceState;
  private snapshotCandidate: PetKitSnapshotCandidate | null = null;
  private apiBaseUrl: string | null = null;
  private readonly liveFeedDelegate: PetKitLiveFeedDelegate | null;

  protected abstract configLabel(): string;
  protected abstract hasCameraModel(deviceType: string): boolean;
  protected abstract createEmptyState(): PetKitDeviceState;
  protected abstract buildWireState(state: TState): PetKitDeviceState;

  constructor(
    device: Device,
    deps: ProviderDeps,
    options?: { liveFeedDelegate?: PetKitLiveFeedDelegate },
  ) {
    this.device = device;
    this.deps = deps;
    this.deviceId = device.id;
    this.config = requireWithSchema(
      PetKitDeviceConfigSchema,
      device.config,
      this.configLabel(),
    );
    this.wireState = this.createEmptyState();
    this.liveFeedDelegate = options?.liveFeedDelegate ?? null;
  }

  protected hasCamera(): boolean {
    return this.hasCameraModel(this.config.device_type);
  }

  protected deviceType(): string {
    return this.config.device_type.toLowerCase();
  }

  async connect(): Promise<void> {
    this.status = 'online';
    this.deps.presence.reportOnline(this.deviceId);
  }

  async disconnect(): Promise<void> {
    this.status = 'offline';
    this.deps.presence.reportOffline(this.deviceId);
  }

  getStatus(): DeviceStatus {
    return this.status;
  }

  getState(): Record<string, unknown> {
    return { ...this.wireState };
  }

  getSignals(): DeviceSignal[] {
    const signals: DeviceSignal[] = [];
    const occupied =
      this.wireState.petInTime != null && this.wireState.petInTime !== 0;
    const feederActive =
      (this.wireState.eating != null && this.wireState.eating !== 0) ||
      (this.wireState.feeding != null && this.wireState.feeding !== 0);

    if (this.wireState.petInTime !== undefined) {
      signals.push(
        statusSignal(
          { key: DEVICE_SIGNAL_KEYS.OCCUPANCY, icon: 'litter' },
          occupied
            ? 'devices.signals.values.occupied'
            : 'devices.signals.values.idle',
          false,
        ),
      );
    }

    if (
      this.wireState.eating !== undefined ||
      this.wireState.feeding !== undefined
    ) {
      signals.push(
        statusSignal(
          { key: DEVICE_SIGNAL_KEYS.FEEDER_ACTIVITY, icon: 'food' },
          feederActive
            ? 'devices.signals.values.active'
            : 'devices.signals.values.idle',
          false,
        ),
      );
    }

    if (this.wireState.lastRefreshedAt) {
      signals.push(
        timestampSignal(
          { key: DEVICE_SIGNAL_KEYS.LAST_REFRESHED, icon: 'clock' },
          this.wireState.lastRefreshedAt,
        ),
      );
    }

    return signals;
  }

  getDeviceType(): string {
    return this.deviceType();
  }

  setSnapshotCandidate(
    candidate: PetKitSnapshotCandidate | null,
    apiBaseUrl?: string | null,
  ): void {
    this.snapshotCandidate = candidate;
    this.apiBaseUrl = apiBaseUrl ?? null;
  }

  updateFromCloud(detail: { state: TState }): void {
    this.wireState = this.buildWireState(detail.state);
    this.status = 'online';
    this.deps.presence.reportOnline(this.deviceId);
  }

  updateDevice(device: Device): void {
    this.device = device;
    this.config = requireWithSchema(
      PetKitDeviceConfigSchema,
      device.config,
      this.configLabel(),
    );
  }

  async getSnapshotBuffer(): Promise<Buffer | undefined> {
    if (!this.wireState.hasCamera) {
      return undefined;
    }

    return getPetKitSnapshotBufferWithLiveFallback({
      deviceId: this.deviceId,
      candidate: this.snapshotCandidate,
      apiBaseUrl: this.apiBaseUrl,
      grabLiveFrame: this.liveFeedDelegate?.grabLiveFrame?.bind(
        this.liveFeedDelegate,
      ),
    });
  }

  async getLiveFeedSession(): Promise<LiveFeedSessionDTO | null> {
    if (!this.wireState.hasCamera || !this.liveFeedDelegate) {
      return null;
    }

    return this.liveFeedDelegate.getLiveFeedSession(this.deviceId);
  }

  async stopLiveFeed(): Promise<void> {
    if (!this.liveFeedDelegate) return;
    await this.liveFeedDelegate.stopLiveFeed(this.deviceId);
  }

  async exchangeLiveFeedSignal(
    request: LiveFeedSignalRequestDTO,
  ): Promise<LiveFeedSignalResponseDTO | null> {
    if (!this.liveFeedDelegate) return null;
    return this.liveFeedDelegate.exchangeLiveFeedSignal(this.deviceId, request);
  }
}
