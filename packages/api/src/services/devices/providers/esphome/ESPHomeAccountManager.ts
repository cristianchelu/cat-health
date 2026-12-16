import { Bonjour } from 'bonjour-service';
import { EspHomeClient } from 'esphome-client';
import {
  getNumberValue,
  getStringValue,
  isRecord,
  type DeviceType,
} from 'shared';
import type {
  AccountManager,
  DeviceController,
  DiscoveredDevice,
  ProviderDeps,
  Device,
  ProviderAccount,
} from '../../types.ts';
import { FountainController } from './FountainController.ts';
import { LitterboxController } from './LitterboxController.ts';
import { mapEspHomeServiceToDiscovery } from './discovery.ts';

export class ESPHomeAccountManager implements AccountManager {
  readonly accountId: number;
  private controllers = new Map<number, DeviceController>();
  private account: ProviderAccount;
  private deps: ProviderDeps;

  constructor(account: ProviderAccount, deps: ProviderDeps) {
    this.account = account;
    this.deps = deps;
    this.accountId = account.id;
  }

  async initialize(): Promise<void> {
    const devices = await this.deps.db
      .selectFrom('device')
      .selectAll()
      .where('provider_account_id', '=', this.accountId)
      .where('enabled', '=', 1)
      .execute();

    console.log(
      `Initializing ${devices.length} devices for account ${this.account.name}`,
    );

    for (const device of devices) {
      try {
        this.instantiateDeviceController(device);
      } catch (err) {
        console.error(
          `Failed to instantiate controller for device ${device.id}:`,
          err,
        );
      }
    }
  }

  async shutdown(): Promise<void> {
    for (const controller of this.controllers.values()) {
      await controller.disconnect();
    }
    this.controllers.clear();
  }

  async invalidateDeviceController(deviceId: number): Promise<void> {
    const controller = this.controllers.get(deviceId);
    if (controller) {
      await controller.disconnect();
      this.controllers.delete(deviceId);
    }
  }

  async discoverDevices(): Promise<DiscoveredDevice[]> {
    return new Promise((resolve) => {
      const bonjour = new Bonjour();
      const devices: DiscoveredDevice[] = [];

      const browser = bonjour.find({ type: 'esphomelib' }, (service) => {
        if (devices.some((d) => d.externalId === service.host)) return;

        const discovered = mapEspHomeServiceToDiscovery({
          host: service.host,
          name: service.name,
          port: service.port,
          txt: service.txt,
          addresses: service.addresses,
        });
        if (discovered) {
          devices.push(discovered);
        }
      });

      // Wait for 3 seconds to collect devices
      setTimeout(() => {
        browser.stop();
        bonjour.destroy();
        resolve(devices);
      }, 3000);
    });
  }

  instantiateDeviceController(device: Device): DeviceController {
    const existing = this.controllers.get(device.id);
    if (existing) {
      return existing;
    }

    let controller: DeviceController;
    if (device.type === 'water_fountain') {
      controller = new FountainController(device, this.deps);
    } else if (device.type === 'litterbox') {
      controller = new LitterboxController(device, this.deps);
    } else {
      throw new Error(
        `Unsupported device type for ESPHome provider: ${device.type}`,
      );
    }

    // Start connection
    controller.connect().catch((err) => {
      console.error(`Failed to connect to device ${device.id}:`, err);
    });

    this.controllers.set(device.id, controller);
    return controller;
  }

  async validateDeviceConfig(device: {
    type: DeviceType;
    config: unknown;
  }): Promise<void> {
    const config = isRecord(device.config) ? device.config : {};
    const host = getStringValue(config, 'host');
    if (!host) {
      throw new Error('Device host is required');
    }

    const client = new EspHomeClient({
      host,
      port: getNumberValue(config, 'port') ?? 6053,
      psk: getStringValue(config, 'encryptionKey'),
      clientId: 'CatHealth Validator',
      // One probe, no retries: a wrong host should fail, not back off.
      reconnect: false,
      keepAlive: false,
    });

    const signal = AbortSignal.timeout(5000);
    try {
      await client.connect({ signal });
    } catch (err) {
      throw signal.aborted ? new Error('Connection timed out') : err;
    } finally {
      client.disconnect();
    }
  }
}
