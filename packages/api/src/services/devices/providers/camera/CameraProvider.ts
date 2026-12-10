import type { ProviderCapabilities } from 'shared';
import type {
  DeviceProvider,
  ProviderAccount,
  ProviderDeps,
  AccountManager,
} from '../../types.ts';
import { splitUrlCredentials } from '../../secretConfig.ts';
import { CameraAccountManager } from './CameraAccountManager.ts';

export class CameraProvider implements DeviceProvider {
  readonly name = 'camera';
  readonly category = 'devices';
  readonly internal = true;
  readonly capabilities: ProviderCapabilities = {
    skip_discovery: true,
    supported_device_types: ['camera'],
  };

  createAccountManager(
    account: ProviderAccount,
    deps: ProviderDeps,
  ): AccountManager {
    return new CameraAccountManager(account, deps);
  }

  validateAccountConfig(config: unknown): boolean {
    return typeof config === 'object' && config !== null;
  }

  /**
   * The snapshot URL without the credentials written into it, which become the
   * camera's `snapshotAuth` unless the config sends one.
   */
  normalizeDeviceConfig(device: {
    config: Record<string, unknown>;
  }): Record<string, unknown> {
    const { config } = device;
    if (typeof config.snapshotUrl !== 'string') return config;
    const credentials = splitUrlCredentials(config.snapshotUrl);
    if (!credentials) return config;
    return {
      ...config,
      snapshotUrl: credentials.url,
      snapshotAuth:
        config.snapshotAuth ||
        `${credentials.username}:${credentials.password}`,
    };
  }
}
