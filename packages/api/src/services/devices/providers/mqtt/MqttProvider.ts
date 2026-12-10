import type { ProviderCapabilities } from 'shared';
import type {
  AccountManager,
  DeviceProvider,
  ProviderAccount,
  AccountDeps,
} from '../../types.ts';
import { splitUrlCredentials } from '../../secretConfig.ts';
import { MqttAccountManager } from './MqttAccountManager.ts';
import { parseMqttAccountConfig, probeMqttBroker } from './mqttConnection.ts';

export class MqttProvider implements DeviceProvider {
  readonly name = 'mqtt';
  readonly category = 'service';
  readonly internal = false;
  /*
   * The account is a broker connection, not yet a source of hardware. Device
   * discovery under our own topic prefix comes later
   * (summaries/mqtt-integration-plan.md §5.4); until then an account legally
   * owns nothing, the same shape an inference account has.
   */
  readonly capabilities: ProviderCapabilities = {
    supported_device_types: [],
    offers_mqtt_transport: true,
  };
  /** A broker on the LAN: come back quickly, and nobody upstream to spare. */
  readonly retryPolicy = { baseMs: 5_000, maxMs: 60_000 };

  createAccountManager(
    account: ProviderAccount,
    deps: AccountDeps,
  ): AccountManager {
    return new MqttAccountManager(account, deps);
  }

  validateAccountConfig(config: unknown): boolean {
    return parseMqttAccountConfig(config) !== undefined;
  }

  /**
   * The broker URL without the credentials written into it, which become the
   * account's username and password. They replace the fields because the MQTT
   * client lets a URL's credentials win over its options.
   */
  normalizeAccountConfig(
    config: Record<string, unknown>,
  ): Record<string, unknown> {
    if (typeof config.url !== 'string') return config;
    const credentials = splitUrlCredentials(config.url);
    if (!credentials) return config;
    return {
      ...config,
      url: credentials.url,
      ...(credentials.username ? { username: credentials.username } : {}),
      ...(credentials.password ? { password: credentials.password } : {}),
    };
  }

  async probeAccountConfig(config: unknown): Promise<void> {
    const parsed = parseMqttAccountConfig(config);
    if (!parsed) {
      throw new Error('MQTT account config must include a broker URL');
    }
    await probeMqttBroker(parsed);
  }
}
