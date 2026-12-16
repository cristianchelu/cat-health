import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { FormInput } from '@/components/ui/form';
import type { ProviderAccountFieldsProps } from '../accountConfigTypes.ts';

export const PetKitAccountFields: React.FC<ProviderAccountFieldsProps> = ({
  control,
  mode,
}) => {
  const { t } = useTranslation();

  return (
    <>
      <FormInput
        name="config.username"
        control={control}
        type="email"
        autoComplete="username"
        label={t('settings.petkit_username_label')}
        placeholder={t('settings.petkit_username_placeholder')}
        rules={{ required: t('settings.petkit_username_required') }}
      />
      <FormInput
        name="config.password"
        control={control}
        type="password"
        autoComplete={mode === 'connect' ? 'new-password' : 'current-password'}
        label={t('settings.petkit_password_label')}
        placeholder={t('settings.petkit_password_placeholder')}
        rules={{ required: t('settings.petkit_password_required') }}
      />
    </>
  );
};
