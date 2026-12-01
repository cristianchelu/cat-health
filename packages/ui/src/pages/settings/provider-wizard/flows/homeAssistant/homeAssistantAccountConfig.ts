import type { ProviderAccountDTO, ProviderInfoDTO } from 'shared';
import type { SelectOption } from '@/components/ui/form';
import { getStringValue, isRecord } from '@/lib/utils';
import {
  publishingSelectionOf,
  readPublishingDraft,
  type PublishingDraft,
} from '../../../providers/publishingSelection.ts';
import type { AccountIdentityContext } from '../providerBrandRegistry.ts';

/**
 * Pure helpers for the Home Assistant account config. Provider-scoped: only
 * provider modules may read account-config internals.
 */

export type HomeAssistantConfigFormValues = {
  /** The broker account's id as the select holds it; empty while unpicked. */
  broker_account_id: string;
  discovery_prefix: string;
  /** Edited by the account page's publishing section, carried through here. */
  publishing: PublishingDraft;
};

export const homeAssistantDefaultConfigValues: HomeAssistantConfigFormValues = {
  broker_account_id: '',
  discovery_prefix: '',
  publishing: readPublishingDraft(undefined),
};

function brokerAccountId(config: unknown): number | undefined {
  if (!isRecord(config) || !isRecord(config.via)) return undefined;
  const { kind, account_id } = config.via;
  return kind === 'mqtt' && typeof account_id === 'number'
    ? account_id
    : undefined;
}

/** Never throws — a malformed config still has to open in the form. */
export function homeAssistantToFormValues(
  config: unknown,
): HomeAssistantConfigFormValues {
  const brokerId = brokerAccountId(config);
  const stored = isRecord(config) ? config : {};
  return {
    broker_account_id: brokerId === undefined ? '' : String(brokerId),
    discovery_prefix: getStringValue(stored, 'discovery_prefix') ?? '',
    publishing: readPublishingDraft(stored.publishing),
  };
}

/**
 * A blank prefix and an empty selection are left out, so the stored config
 * says what was set and nothing more. An unpicked broker leaves `via` out
 * too: the form refuses to submit without one, and inventing an id here would
 * point the account at a broker nobody chose.
 */
export function homeAssistantToConfig(
  values: Record<string, unknown>,
): Record<string, unknown> {
  const config: Record<string, unknown> = {};
  const brokerId = Number(getStringValue(values, 'broker_account_id') ?? '');
  if (Number.isInteger(brokerId) && brokerId > 0) {
    config.via = { kind: 'mqtt', account_id: brokerId };
  }
  const prefix = (getStringValue(values, 'discovery_prefix') ?? '').trim();
  if (prefix) config.discovery_prefix = prefix;
  const publishing = publishingSelectionOf(
    readPublishingDraft(values.publishing),
  );
  if (publishing) config.publishing = publishing;
  return config;
}

/** Short identity line for the providers listing: the broker it goes through. */
export function homeAssistantAccountIdentity(
  config: unknown,
  { accounts, t }: AccountIdentityContext,
): string | undefined {
  const brokerId = brokerAccountId(config);
  const broker = accounts.find((account) => account.id === brokerId);
  return broker
    ? t('settings.home_assistant_identity', { broker: broker.name })
    : undefined;
}

/** The accounts a Home Assistant account can publish through. */
export function brokerAccounts(
  accounts: ProviderAccountDTO[],
  providers: ProviderInfoDTO[],
): ProviderAccountDTO[] {
  return accounts.filter(
    (account) =>
      providers.find((provider) => provider.name === account.provider)
        ?.capabilities.offers_mqtt_transport === true,
  );
}

/** A broker account as a choice: its name, then what identifies it. */
export function brokerOption(
  account: Pick<ProviderAccountDTO, 'id' | 'name'>,
  identity: string | undefined,
): SelectOption {
  return {
    value: String(account.id),
    label: [account.name, identity].filter(Boolean).join(' · '),
  };
}
