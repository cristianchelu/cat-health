import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Search, Settings } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/Button';
import type { ProviderAccountDTO } from 'shared';
import { useProviders, useDevices } from '@/hooks/queries/deviceQueries';
import { backState } from '@/lib/navigationBack';
import { countDevicesByAccount } from '../../providers/providerListUtils.ts';
import { getProviderBrand } from '../flows/providerBrandRegistry.ts';
import { providerRegistersDevices } from '../wizardPlan.ts';
import {
  ProviderPickerList,
  type PickerGroup,
  type PickerOption,
} from '../components/ProviderPickerList';
import { Callout } from '@/components/ui/Callout';

interface SelectAccountStepProps {
  accounts: ProviderAccountDTO[];
  onContinue: (accountId: number) => void;
}

/**
 * Choose which account a new device arrives through.
 *
 * Devices don't stand alone — they come in via a provider — so this step makes
 * the source explicit, and points at Providers when the account you need isn't
 * connected yet.
 */
export const SelectAccountStep: React.FC<SelectAccountStepProps> = ({
  accounts,
  onContinue,
}) => {
  const { t } = useTranslation();
  const { data: providers = [] } = useProviders();
  const { data: devices = [] } = useDevices();
  const [selected, setSelected] = React.useState<string | null>(null);
  const headingId = React.useId();

  const deviceCounts = React.useMemo(
    () => countDevicesByAccount(devices),
    [devices],
  );

  const toOption = (account: ProviderAccountDTO): PickerOption => {
    const brand = getProviderBrand(account.provider);
    const identity = brand.accountIdentity?.(account.config, { accounts, t });
    const count = deviceCounts.get(account.id) ?? 0;
    return {
      value: String(account.id),
      title: account.name,
      provider: account.provider,
      disabled: !account.enabled,
      meta: [
        identity,
        t('settings.device_count', { count }),
        account.enabled ? undefined : t('settings.disabled'),
      ]
        .filter(Boolean)
        .join(' · '),
    };
  };

  /*
   * An account whose provider isn't registered has no manager behind it, so
   * discovery would fail outright, and one whose provider registers no devices
   * has nothing for this wizard to add. Neither is actionable here, so they
   * stay out of the list.
   */
  const known = accounts.filter((account) => {
    const provider = providers.find((p) => p.name === account.provider);
    return provider != null && providerRegistersDevices(provider.capabilities);
  });
  /*
   * A disabled account is listed but not selectable. Hiding it would leave a
   * user whose only account is switched off in front of an empty picker with
   * nothing to explain why their account vanished.
   */
  const selectable = known.filter((account) => account.enabled);

  const cloudAccounts = known.filter((a) => !a.internal);
  // Internal providers are how local hardware is added — a camera or an
  // ESPHome node has no cloud account behind it.
  const localAccounts = known.filter((a) => a.internal);

  const groups: PickerGroup[] = [];
  if (cloudAccounts.length > 0) {
    groups.push({
      label: t('settings.your_connected_providers'),
      options: cloudAccounts.map(toOption),
    });
  }
  if (localAccounts.length > 0) {
    groups.push({
      label: t('settings.add_without_cloud_account'),
      options: localAccounts.map(toOption),
    });
  }

  const selectedAccount = selectable.find((a) => String(a.id) === selected);
  const skipsDiscovery = selectedAccount
    ? (providers.find((p) => p.name === selectedAccount.provider)?.capabilities
        .skip_discovery ?? false)
    : false;

  return (
    <div className="connect-provider-step">
      <h2 id={headingId}>{t('settings.select_account_title')}</h2>
      <p className="connect-provider-subtitle">
        {t('settings.select_account_subtitle')}
      </p>

      {/* The heading is the prompt; a legend would repeat it to a screen reader. */}
      {groups.length > 0 && (
        <ProviderPickerList
          labelledBy={headingId}
          groups={groups}
          value={selected}
          onChange={setSelected}
        />
      )}

      <Callout tone="info" className="provider-wizard-note">
        {t('settings.provider_missing_hint')}{' '}
        <Link
          to="/settings/providers"
          replace
          state={backState('/settings', t('navigation.settings'))}
        >
          {t('settings.providers')}
        </Link>
      </Callout>

      <div className="connect-provider-actions">
        <Button
          type="button"
          disabled={!selectedAccount}
          onClick={() => selectedAccount && onContinue(selectedAccount.id)}
        >
          {skipsDiscovery ? <Settings size="1em" /> : <Search size="1em" />}
          {skipsDiscovery
            ? t('settings.configure_device')
            : t('settings.scan_devices')}
        </Button>
      </div>
    </div>
  );
};
