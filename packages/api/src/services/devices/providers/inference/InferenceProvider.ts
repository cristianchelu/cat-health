import { isRecord, type ProviderCapabilities } from 'shared';
import type {
  DeviceProvider,
  ProviderAccount,
  AccountManager,
} from '../../types.ts';
import { refuseUrlCredentials } from '../../secretConfig.ts';
import { InferenceAccountManager } from './InferenceAccountManager.ts';

export class InferenceProvider implements DeviceProvider {
  readonly name = 'inference';
  readonly category = 'service';
  readonly internal = false; // User-visible in provider list
  /*
   * No device types at all: an inference account is a credential the app bills
   * recognition against, not a source of hardware. `supports_recognition` is
   * what makes it eligible for a device's recognition attachment.
   */
  readonly capabilities: ProviderCapabilities = {
    supported_device_types: [],
    supports_recognition: true,
  };

  createAccountManager(account: ProviderAccount): AccountManager {
    return new InferenceAccountManager(account);
  }

  /** The service takes its key in `api_key`, so credentials in its address are refused. */
  normalizeAccountConfig(
    config: Record<string, unknown>,
  ): Record<string, unknown> {
    refuseUrlCredentials(config.base_url, 'The inference service address');
    return config;
  }

  validateAccountConfig(config: unknown): boolean {
    if (!isRecord(config)) return false;
    return (
      typeof config.api_key === 'string' &&
      config.api_key.length > 0 &&
      typeof config.base_url === 'string' &&
      config.base_url.length > 0
    );
  }
}
