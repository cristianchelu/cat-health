import { parseWithSchema, type DeviceSignal, type DeviceStatus } from 'shared';

import type { Device, DeviceController, ProviderDeps } from '../../types.ts';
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

  constructor(device: Device, deps: ProviderDeps) {
    this.device = device;
    this.deps = deps;
    this.deviceId = device.id;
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
