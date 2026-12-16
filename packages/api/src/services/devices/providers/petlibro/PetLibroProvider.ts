import { isRecord, parseWithSchema, PetLibroAccountConfigSchema } from 'shared';
import type { ProviderCapabilities } from 'shared';

import type {
  AccountDeps,
  AccountManager,
  DeviceProvider,
  ProviderAccount,
} from '../../types.ts';
import { PetLibroAccountManager } from './PetLibroAccountManager.ts';
import { PetLibroDeviceConfigSchema } from './petlibroSchemas.ts';

/** True when two configs name different PetLibro accounts. */
function namesAnotherAccount(previous: unknown, next: unknown): boolean {
  const prev = isRecord(previous) ? previous : {};
  const nextConfig = isRecord(next) ? next : {};
  return prev.email !== nextConfig.email || prev.region !== nextConfig.region;
}

export class PetLibroProvider implements DeviceProvider {
  readonly name = 'petlibro';
  readonly category = 'devices';
  readonly internal = false;
  /**
   * Pet linking stays off until some ingested record names a pet; the manager
   * already answers `listRemotePets` for when one does.
   */
  readonly capabilities: ProviderCapabilities = {
    supports_discovery: true,
    supports_pet_linking: false,
    supported_device_types: ['feeder', 'water_fountain', 'litterbox'],
  };

  createAccountManager(
    account: ProviderAccount,
    deps: AccountDeps,
  ): AccountManager {
    return new PetLibroAccountManager(account, deps);
  }

  validateAccountConfig(config: unknown): boolean {
    return parseWithSchema(PetLibroAccountConfigSchema, config) !== undefined;
  }

  /** The product name the cloud listed the device under at discovery. */
  deviceModel({ config }: { config: unknown }): string | null {
    return (
      parseWithSchema(PetLibroDeviceConfigSchema, config)?.product_name ?? null
    );
  }

  /**
   * Registered devices are keyed by serials in one PetLibro account, so moving
   * the config to another account would leave them pointing at devices it
   * does not own.
   */
  validateAccountConfigChange({
    previousConfig,
    nextConfig,
    registeredDeviceCount,
  }: {
    previousConfig: unknown;
    nextConfig: unknown;
    registeredDeviceCount: number;
  }): string | null {
    if (registeredDeviceCount === 0) return null;
    if (!namesAnotherAccount(previousConfig, nextConfig)) return null;
    return `Cannot change the account email or region while ${registeredDeviceCount} device(s) are registered to it: their serials belong to the previous account. Remove the devices first, or add a separate account.`;
  }

  /**
   * New credentials make the stored token useless. Another account also makes
   * the cursors meaningless; a new password for the same account keeps them.
   */
  reconcileRuntimeState({
    previousConfig,
    nextConfig,
    runtimeState,
  }: {
    previousConfig: unknown;
    nextConfig: unknown;
    runtimeState: unknown;
  }): Record<string, unknown> {
    const runtime = isRecord(runtimeState) ? { ...runtimeState } : {};
    const prev = isRecord(previousConfig) ? previousConfig : {};
    const next = isRecord(nextConfig) ? nextConfig : {};
    const anotherAccount = namesAnotherAccount(prev, next);

    if (anotherAccount || prev.password !== next.password) {
      delete runtime.token;
    }
    if (anotherAccount) delete runtime.sync;
    return runtime;
  }
}
