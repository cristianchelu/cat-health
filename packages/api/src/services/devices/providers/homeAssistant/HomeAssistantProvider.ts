import type { ProviderCapabilities } from 'shared';
import type {
  AccountDeps,
  AccountManager,
  DeviceProvider,
  ProviderAccount,
  ProviderDeps,
} from '../../types.ts';
import { resolveBrokerTransport } from './brokerTransport.ts';
import {
  HomeAssistantAccountManager,
  topicSpaceFor,
} from './HomeAssistantAccountManager.ts';
import {
  parseHomeAssistantConfig,
  parseHomeAssistantRuntime,
} from './homeAssistantConfig.ts';
import { withdrawAnnounced } from './HomeAssistantPublisher.ts';
import { publisherAvailabilityTopic } from './topics.ts';

export class HomeAssistantProvider implements DeviceProvider {
  readonly name = 'home_assistant';
  readonly category = 'smart_home';
  readonly internal = false;
  readonly capabilities: ProviderCapabilities = {
    supported_device_types: [],
    supports_publishing: true,
  };
  /** Waits on a broker on the LAN, so it follows that broker's pace. */
  readonly retryPolicy = { baseMs: 5_000, maxMs: 60_000 };

  createAccountManager(
    account: ProviderAccount,
    deps: AccountDeps,
  ): AccountManager {
    return new HomeAssistantAccountManager(account, deps);
  }

  validateAccountConfig(config: unknown): boolean {
    return parseHomeAssistantConfig(config) !== undefined;
  }

  async withdrawPublished(
    account: ProviderAccount,
    deps: ProviderDeps,
  ): Promise<Record<string, unknown>> {
    const config = parseHomeAssistantConfig(account.config);
    if (!config) {
      throw new Error('Home Assistant account config must name a broker');
    }
    const runtime = parseHomeAssistantRuntime(account.runtime_state);
    const transport = await resolveBrokerTransport(
      deps.db,
      deps.accounts,
      runtime.announced_via ?? config.via.account_id,
    );
    await withdrawAnnounced(transport, runtime.announced ?? {});
    await transport.publish(
      publisherAvailabilityTopic(topicSpaceFor(transport, config, account.id)),
      '',
      { retain: true, qos: 1 },
    );
    return {};
  }
}
