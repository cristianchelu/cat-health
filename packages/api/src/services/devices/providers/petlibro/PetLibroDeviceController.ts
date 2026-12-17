import { parseWithSchema, type DeviceSignal, type DeviceStatus } from 'shared';

import type { ControlSurface } from '../../control/types.ts';
import type { Device, DeviceController, ProviderDeps } from '../../types.ts';
import { PETLIBRO_WEIGHING_FEEDERS } from './constants.ts';
import {
  createFeederControlSurface,
  type PetLibroFeederWriter,
} from './feederControls.ts';
import {
  PetLibroDeviceConfigSchema,
  type PetLibroDataRealInfo,
  type PetLibroDeviceConfig,
  type PetLibroRealInfo,
} from './petlibroSchemas.ts';
import { petLibroSignals, type PetLibroLiveState } from './petLibroSignals.ts';

/**
 * A PetLibro device as the cloud last described it. It holds no connection of
 * its own: the account manager polls and hands over what it learned.
 */
export class PetLibroDeviceController implements DeviceController {
  readonly deviceId: number;
  private device: Device;
  private readonly deps: ProviderDeps;
  private status: DeviceStatus = 'unknown';
  private live: PetLibroLiveState = { real: {}, data: {} };
  private readonly controlSurface: ControlSurface | undefined;

  constructor(
    device: Device,
    deps: ProviderDeps,
    feederWriter?: PetLibroFeederWriter,
  ) {
    this.device = device;
    this.deps = deps;
    this.deviceId = device.id;
    this.controlSurface =
      device.type === 'feeder' && feederWriter
        ? createFeederControlSurface(
            () => ({ ...this.live, weighs: this.weighs }),
            feederWriter,
          )
        : undefined;
  }

  controls(): ControlSurface | undefined {
    return this.controlSurface;
  }

  /** Whether the cloud weighs this feeder's bowl, so its data side is worth asking for. */
  get weighs(): boolean {
    const product = this.config?.product_name;
    return product != null && PETLIBRO_WEIGHING_FEEDERS.has(product);
  }

  get deviceSn(): string {
    return this.device.external_id;
  }

  get type(): Device['type'] {
    return this.device.type;
  }

  /** Undefined for a row whose config predates discovery or was edited by hand. */
  get config(): PetLibroDeviceConfig | undefined {
    return parseWithSchema(PetLibroDeviceConfigSchema, this.device.config);
  }

  /** The raw row config, which also carries the feeder's food compartments. */
  get rowConfig(): Device['config'] {
    return this.device.config;
  }

  updateDevice(device: Device): void {
    this.device = device;
  }

  /** Reachability is the cloud's to say, in `applyRealInfo`. */
  async connect(): Promise<void> {}

  async disconnect(): Promise<void> {
    this.status = 'offline';
    this.deps.presence.reportOffline(this.deviceId);
  }

  getStatus(): DeviceStatus {
    return this.status;
  }

  getState(): Record<string, unknown> {
    return {
      provider: 'petlibro',
      product_name: this.config?.product_name ?? null,
    };
  }

  /** What `/data/data/realInfo` said, for the devices it is asked of. */
  applyDataRealInfo(data: PetLibroDataRealInfo): void {
    this.live = { ...this.live, data };
  }

  getSignals(): DeviceSignal[] {
    return petLibroSignals(this.type, this.live);
  }

  /** What `realInfo` said about the device; a reply without `online` leaves reachability as it was. */
  applyRealInfo(info: PetLibroRealInfo): void {
    this.live = { ...this.live, real: info };
    if (info.online === undefined) return;
    this.status = info.online ? 'online' : 'offline';
    if (info.online) {
      this.deps.presence.reportOnline(this.deviceId);
    } else {
      this.deps.presence.reportOffline(this.deviceId);
    }
  }
}
