import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { SurePetAccountConfigSchema } from 'shared';
import { FormInput } from '@/components/ui/form';
import type { ProviderAccountFieldsProps } from '../accountConfigTypes.ts';
import { RemoveStoredSecret } from '../shared/RemoveStoredSecret.tsx';
import { useStoredSecret } from '../shared/useStoredSecret.ts';

export const SurePetAccountFields: React.FC<ProviderAccountFieldsProps> = ({
  control,
  mode,
  storedSecrets,
}) => {
  const { t } = useTranslation();
  const password = useStoredSecret({
    control,
    name: 'config.password',
    secret: 'password',
    schema: SurePetAccountConfigSchema,
    storedSecrets,
  });

  return (
    <>
      <FormInput
        name="config.email"
        control={control}
        type="email"
        autoComplete="username"
        label={t('settings.surepet_email_label')}
        placeholder={t('settings.surepet_email_placeholder')}
        rules={{ required: t('settings.surepet_email_required') }}
      />
      <FormInput
        name="config.password"
        control={control}
        type="password"
        autoComplete={mode === 'connect' ? 'new-password' : 'current-password'}
        label={t('settings.surepet_password_label')}
        placeholder={
          password.kept
            ? t('settings.stored_secret_placeholder')
            : t('settings.surepet_password_placeholder')
        }
        rules={
          password.kept
            ? undefined
            : { required: t('settings.surepet_password_required') }
        }
      />
      {password.removable && <RemoveStoredSecret onRemove={password.remove} />}
    </>
  );
};
