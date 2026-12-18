import { Type } from '@fastify/type-provider-typebox';
import { parseWithSchema, type ProviderCapabilities } from 'shared';
import type {
  DeviceProvider,
  ProviderAccount,
  ProviderDeps,
  AccountManager,
} from '../../types.ts';
import { ESPHomeAccountManager } from './ESPHomeAccountManager.ts';
import { ESPHomeConfigSchema } from './BaseESPHomeController.ts';

const ModelConfigSchema = Type.Pick(ESPHomeConfigSchema, ['projectName']);

export class ESPHomeProvider implements DeviceProvider {
  readonly name = 'esphome';
  readonly category = 'devices';
  readonly internal = true;
  readonly capabilities: ProviderCapabilities = {
    supports_discovery: true,
    allows_direct_registration: true,
    supported_device_types: ['litterbox', 'water_fountain'],
    pet_link_scope: 'device',
  };

  createAccountManager(
    account: ProviderAccount,
    deps: ProviderDeps,
  ): AccountManager {
    return new ESPHomeAccountManager(account, deps);
  }

  /** The firmware's `Vendor.Product`, as it reported it on connect. */
  deviceModel({ config }: { config: unknown }): string | null {
    return parseWithSchema(ModelConfigSchema, config)?.projectName ?? null;
  }

  validateAccountConfig(config: unknown): boolean {
    // ESPHome provider might not need much config if it's just local discovery,
    // or it might need a list of static IPs if mDNS is not reliable.
    // For now, we accept any object.
    return typeof config === 'object' && config !== null;
  }
}
