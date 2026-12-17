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
  PostLiveFeedSignalBodyDTO,
  PostLiveFeedSignalResponseDTO,
  PetKitDeviceConfig,
} from 'shared';
import type {
  Camera,
  DeviceController,
  Device,
  LiveStreamCapable,
  ProviderDeps,
} from '../../types.ts';
import { PetKitPowerMode } from '../../../../lib/petkit/const/devices.ts';
import { flagSignal, timestampSignal } from '../../signalBuilders.ts';
import { isDispensing, isPetEating, isPetInBox } from './occupancy.ts';
import type { PetKitSnapshotCandidate } from './snapshotCandidate.ts';
import type { PetKitLiveFeedDelegate } from './liveFeedDelegate.ts';
import { getPetKitSnapshotBufferWithLiveFallback } from './liveSnapshot.ts';

/** What every PetKit device's detail says about its power, as `PetKitPowerMode` names it. */
interface PoweredState {
  pim: number | null;
}

/**
 * Shared PetKit controller plumbing (presence, snapshot, live-feed delegation).
 * Subclasses supply only the device-family specifics: the config label, the
 * camera-model check, how the wire state is shaped from cloud detail, and the
 * sensors that detail carries.
 */

export abstract class PetKitDeviceController<TState extends PoweredState>
  implements DeviceController, Camera, LiveStreamCapable
{
  readonly deviceId: number;
  protected device: Device;
  protected readonly deps: ProviderDeps;
  protected config: PetKitDeviceConfig;
  protected status: DeviceStatus = 'unknown';
  protected wireState: PetKitDeviceState;
  /** The last detail the cloud sent, which the family's sensors are read from. */
  protected detail: TState | null = null;
  private snapshotCandidate: PetKitSnapshotCandidate | null = null;
  private apiBaseUrl: string | null = null;
  private readonly liveFeedDelegate: PetKitLiveFeedDelegate | null;

  protected abstract configLabel(): string;
  protected abstract hasCameraModel(deviceType: string): boolean;
  protected abstract createEmptyState(): PetKitDeviceState;
  protected abstract buildWireState(state: TState): PetKitDeviceState;
  protected abstract detailSignals(state: TState): DeviceSignal[];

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
    const { petInTime, eating, feeding } = this.wireState;

    if (petInTime !== undefined) {
      signals.push(
        flagSignal(
          { key: DEVICE_SIGNAL_KEYS.PET_PRESENT, icon: 'litter' },
          isPetInBox(petInTime),
        ),
      );
    }
    if (eating !== undefined) {
      signals.push(
        flagSignal(
          { key: DEVICE_SIGNAL_KEYS.PET_PRESENT, icon: 'food' },
          isPetEating(eating),
        ),
      );
    }
    if (feeding !== undefined) {
      signals.push(
        flagSignal(
          { key: DEVICE_SIGNAL_KEYS.DISPENSING, icon: 'food' },
          isDispensing(feeding),
        ),
      );
    }

    if (this.detail) {
      signals.push(...this.detailSignals(this.detail));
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
    this.detail = detail.state;
    this.wireState = this.buildWireState(detail.state);
    if (detail.state.pim === PetKitPowerMode.OFFLINE) {
      this.status = 'offline';
      this.deps.presence.reportOffline(this.deviceId);
      return;
    }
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

  hasLiveFeed(): boolean {
    return this.wireState.hasCamera === true && this.liveFeedDelegate != null;
  }

  async getLiveFeedSession(): Promise<LiveFeedSessionDTO | null> {
    if (!this.hasLiveFeed() || !this.liveFeedDelegate) {
      return null;
    }

    return this.liveFeedDelegate.getLiveFeedSession(this.deviceId);
  }

  async stopLiveFeed(): Promise<void> {
    if (!this.liveFeedDelegate) return;
    await this.liveFeedDelegate.stopLiveFeed(this.deviceId);
  }

  async exchangeLiveFeedSignal(
    request: PostLiveFeedSignalBodyDTO,
  ): Promise<PostLiveFeedSignalResponseDTO | null> {
    if (!this.liveFeedDelegate) return null;
    return this.liveFeedDelegate.exchangeLiveFeedSignal(this.deviceId, request);
  }
}
