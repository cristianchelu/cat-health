import type { ProviderCapabilities } from 'shared';
import type {
  DeviceProvider,
  ProviderAccount,
  ProviderDeps,
  AccountManager,
} from '../../types.ts';
import { refuseUrlCredentials } from '../../secretConfig.ts';
import { ThinginoAccountManager } from './ThinginoAccountManager.ts';

export class ThinginoProvider implements DeviceProvider {
  readonly name = 'thingino';
  readonly category = 'devices';
  readonly internal = true;
  readonly capabilities: ProviderCapabilities = {
    supports_discovery: true,
    allows_direct_registration: true,
    supported_device_types: ['camera'],
  };

  createAccountManager(
    account: ProviderAccount,
    deps: ProviderDeps,
  ): AccountManager {
    return new ThinginoAccountManager(account, deps);
  }

  validateAccountConfig(config: unknown): boolean {
    return typeof config === 'object' && config !== null;
  }

  /** The camera's API takes its token in a header, so credentials in its address are refused. */
  normalizeDeviceConfig(device: {
    config: Record<string, unknown>;
  }): Record<string, unknown> {
    refuseUrlCredentials(device.config.origin, 'The camera address');
    return device.config;
  }
}
