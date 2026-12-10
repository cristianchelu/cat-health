import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { InferenceAccountConfigSchema } from 'shared';
import { FormInput } from '@/components/ui/form';
import type { ProviderAccountFieldsProps } from '../accountConfigTypes.ts';
import { RemoveStoredSecret } from '../shared/RemoveStoredSecret.tsx';
import { useStoredSecret } from '../shared/useStoredSecret.ts';

export const InferenceAccountFields: React.FC<ProviderAccountFieldsProps> = ({
  control,
  storedSecrets,
}) => {
  const { t } = useTranslation();
  const apiKey = useStoredSecret({
    control,
    name: 'config.api_key',
    secret: 'api_key',
    schema: InferenceAccountConfigSchema,
    storedSecrets,
  });

  return (
    <>
      <FormInput
        name="config.base_url"
        control={control}
        type="url"
        label={t('settings.inference_base_url_label')}
        placeholder={t('settings.inference_base_url_placeholder')}
        rules={{
          required: t('settings.inference_base_url_required'),
          validate: (value: unknown) => {
            try {
              new URL(String(value));
              return true;
            } catch {
              return t('settings.inference_base_url_invalid');
            }
          },
        }}
      />
      <FormInput
        name="config.api_key"
        control={control}
        type="password"
        autoComplete="off"
        label={t('settings.inference_api_key_label')}
        placeholder={
          apiKey.kept
            ? t('settings.stored_secret_placeholder')
            : t('settings.inference_api_key_placeholder')
        }
        rules={
          apiKey.kept
            ? undefined
            : { required: t('settings.inference_api_key_required') }
        }
      />
      {apiKey.removable && <RemoveStoredSecret onRemove={apiKey.remove} />}
    </>
  );
};
