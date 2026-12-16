import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { ProviderAccountDTO } from 'shared';
import {
  useProviderAccounts,
  useProviders,
  useDevices,
} from '@/hooks/queries/deviceQueries';
import { AppHeader, AppHeaderBar } from '@/components/ui/AppHeader';
import {
  PageMainActionFab,
  PageMainAction,
} from '@/components/ui/PageMainAction';
import { StatusPill } from '@/components/ui/StatusPill';
import { MetaLine } from '@/components/ui/MetaLine';
import { EmptyState, LoadingState } from '@/components/ui/PageState';
import { accountHealthPresentation } from '@/lib/accountHealth';
import {
  CardList,
  CardListContent,
  CardListItem,
} from '@/components/ui/CardList';
import {
  getProviderBrand,
  providerBrandLabel,
} from '../provider-wizard/flows/providerBrandRegistry.ts';
import { ProviderBrandTile } from './components/ProviderBrandTile';
import {
  accountDeviceCount,
  countDevicesByAccount,
} from './providerListUtils.ts';
import './ProvidersPage.css';

interface ProviderRowProps {
  account: ProviderAccountDTO;
  /** Every account, for an identity line that names another one. */
  accounts: ProviderAccountDTO[];
  /** `null` for an account whose provider registers no devices. */
  deviceCount: number | null;
}

const ProviderRow: React.FC<ProviderRowProps> = ({
  account,
  accounts,
  deviceCount,
}) => {
  const { t } = useTranslation();
  const brand = getProviderBrand(account.provider);
  const identity = brand.accountIdentity?.(account.config, { accounts, t });
  const label = providerBrandLabel(brand, t);
  /*
   * The brand tile is decorative, so the service a row belongs to has to be
   * readable text. Accounts named after their provider (the seeded internal
   * ones) already say it in the title — repeating it there would just be noise.
   */
  const brandLabel =
    account.name.trim().toLowerCase() === label.toLowerCase() ? null : label;
  const health = accountHealthPresentation(account.health?.state);
  const meta = [
    brandLabel,
    identity,
    deviceCount === null
      ? null
      : t('settings.device_count', { count: deviceCount }),
  ];

  return (
    <CardListItem
      icon={<ProviderBrandTile provider={account.provider} />}
      to={`/settings/providers/${account.id}`}
      trailing={
        !account.enabled ? (
          <StatusPill variant="off">{t('settings.disabled')}</StatusPill>
        ) : health ? (
          <StatusPill variant={health.pill}>{t(health.labelKey)}</StatusPill>
        ) : null
      }
    >
      <CardListContent
        title={account.name}
        description={<MetaLine nowrap parts={meta} />}
      />
    </CardListItem>
  );
};

const ProvidersPage: React.FC = () => {
  const { t } = useTranslation();
  const accountsQuery = useProviderAccounts();
  const providersQuery = useProviders();
  const devicesQuery = useDevices();

  const devices = devicesQuery.data;
  const deviceCounts = React.useMemo(
    () => countDevicesByAccount(devices ?? []),
    [devices],
  );

  const accounts = accountsQuery.data ?? [];
  const providers = providersQuery.data ?? [];
  const userAccounts = accounts.filter((account) => !account.internal);
  const systemAccounts = accounts.filter((account) => account.internal);

  /*
   * Without this the first paint renders the "no providers yet" state and then
   * swaps to the real list. On a Raspberry Pi that flash lasts long enough to
   * mis-tap, so wait for every query: the device counts are part of every row,
   * "0 devices" is just as wrong as an empty list, and whether a row has a
   * count at all comes from its provider.
   */
  const isLoading =
    accountsQuery.isPending ||
    providersQuery.isPending ||
    devicesQuery.isPending;
  const error =
    accountsQuery.error ?? providersQuery.error ?? devicesQuery.error;

  const row = (account: ProviderAccountDTO) => (
    <ProviderRow
      key={account.id}
      account={account}
      accounts={accounts}
      deviceCount={accountDeviceCount(account, providers, deviceCounts)}
    />
  );

  return (
    <div className="page-shell-narrow page-providers">
      <AppHeader>
        <AppHeaderBar
          back={{ to: '/settings', label: t('navigation.settings') }}
          title={t('settings.providers')}
          actions={
            <PageMainAction
              to="/settings/providers/new"
              label={t('settings.add_provider')}
            />
          }
        />
      </AppHeader>

      {isLoading ? (
        <LoadingState message={t('settings.loading_providers')} />
      ) : error ? (
        <EmptyState
          tone="error"
          message={t('settings.error_loading_providers')}
        />
      ) : (
        <>
          {userAccounts.length > 0 ? (
            <CardList className="providers-page-list">
              {userAccounts.map(row)}
            </CardList>
          ) : (
            /*
             * Deliberately not a tappable "Add provider" card: the header
             * button (desktop) and the FAB (mobile) are already the one add
             * affordance on this screen.
             */
            <EmptyState message={t('settings.no_providers')} />
          )}

          {systemAccounts.length > 0 && (
            <section className="providers-page-system">
              <h2 className="section-label">
                {t('settings.system_integrations')}
              </h2>
              <CardList className="providers-page-list">
                {systemAccounts.map(row)}
              </CardList>
            </section>
          )}
        </>
      )}

      <PageMainActionFab
        to="/settings/providers/new"
        label={t('settings.add_provider')}
      />
    </div>
  );
};

export default ProvidersPage;
