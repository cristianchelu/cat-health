import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useWatch } from 'react-hook-form';
import { HA_DEFAULT_DISCOVERY_PREFIX, isValidHaDiscoveryPrefix } from 'shared';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { FormInput, FormSelect } from '@/components/ui/form';
import {
  useProviderAccounts,
  useProviders,
} from '@/hooks/queries/deviceQueries';
import type { ProviderAccountFieldsProps } from '../accountConfigTypes.ts';
import { getProviderBrand } from '../providerBrandRegistry.ts';
import { brokerAccounts, brokerOption } from './homeAssistantAccountConfig.ts';

export const HomeAssistantAccountFields: React.FC<
  ProviderAccountFieldsProps
> = ({ control, resetField, mode, onConnectProvider, onBlockedChange }) => {
  const { t } = useTranslation();
  const providersQuery = useProviders();
  const accountsQuery = useProviderAccounts();
  const picked = useWatch({ control, name: 'config.broker_account_id' });

  const providers = providersQuery.data ?? [];
  const accounts = accountsQuery.data ?? [];
  const brokers = brokerAccounts(accounts, providers);
  const brokerProvider = providers.find(
    (provider) => provider.capabilities.offers_mqtt_transport,
  )?.name;
  const isLoading = providersQuery.isPending || accountsQuery.isPending;
  const hasNoBroker = !isLoading && brokers.length === 0;
  const onlyBrokerId = brokers.length === 1 ? String(brokers[0].id) : undefined;

  React.useEffect(() => {
    if (mode !== 'connect' || onlyBrokerId === undefined || picked !== '') {
      return;
    }
    resetField('config.broker_account_id', { defaultValue: onlyBrokerId });
  }, [mode, onlyBrokerId, picked, resetField]);

  React.useEffect(() => {
    onBlockedChange(hasNoBroker);
    return () => onBlockedChange(false);
  }, [hasNoBroker, onBlockedChange]);

  return (
    <>
      {hasNoBroker ? (
        <Callout
          tone="info"
          message={t('settings.home_assistant_no_broker')}
          actions={
            brokerProvider === undefined ? null : (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => onConnectProvider(brokerProvider)}
              >
                {t('settings.home_assistant_add_broker')}
              </Button>
            )
          }
        />
      ) : (
        <FormSelect
          name="config.broker_account_id"
          control={control}
          label={t('settings.home_assistant_broker_label')}
          placeholder={t('settings.home_assistant_broker_placeholder')}
          options={brokers.map((account) =>
            brokerOption(
              account,
              getProviderBrand(account.provider).accountIdentity?.(
                account.config,
                { accounts, t },
              ),
            ),
          )}
          disabled={isLoading}
          rules={{ required: t('settings.home_assistant_broker_required') }}
        />
      )}
      <FormInput
        name="config.discovery_prefix"
        control={control}
        autoComplete="off"
        label={t('settings.home_assistant_discovery_prefix_label')}
        description={t('settings.home_assistant_discovery_prefix_hint', {
          prefix: HA_DEFAULT_DISCOVERY_PREFIX,
        })}
        placeholder={HA_DEFAULT_DISCOVERY_PREFIX}
        rules={{
          validate: (value: unknown) => {
            const prefix = String(value ?? '').trim();
            return (
              prefix === '' ||
              isValidHaDiscoveryPrefix(prefix) ||
              t('settings.home_assistant_discovery_prefix_invalid')
            );
          },
        }}
      />
    </>
  );
};
