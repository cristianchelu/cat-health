import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { PETLIBRO_PASSWORD_MAX_LENGTH, PETLIBRO_REGIONS } from 'shared';
import { FormInput, FormSelect } from '@/components/ui/form';
import type { ProviderAccountFieldsProps } from '../accountConfigTypes.ts';

export const PetLibroAccountFields: React.FC<ProviderAccountFieldsProps> = ({
  control,
  mode,
}) => {
  const { t } = useTranslation();

  return (
    <>
      <FormInput
        name="config.email"
        control={control}
        type="email"
        autoComplete="username"
        label={t('settings.petlibro_email_label')}
        placeholder={t('settings.petlibro_email_placeholder')}
        rules={{ required: t('settings.petlibro_email_required') }}
      />
      <FormInput
        name="config.password"
        control={control}
        type="password"
        autoComplete={mode === 'connect' ? 'new-password' : 'current-password'}
        label={t('settings.petlibro_password_label')}
        placeholder={t('settings.petlibro_password_placeholder')}
        rules={{
          required: t('settings.petlibro_password_required'),
          maxLength: {
            value: PETLIBRO_PASSWORD_MAX_LENGTH,
            message: t('settings.petlibro_password_too_long', {
              max: PETLIBRO_PASSWORD_MAX_LENGTH,
            }),
          },
        }}
      />
      <FormSelect
        name="config.region"
        control={control}
        label={t('settings.petlibro_region_label')}
        options={PETLIBRO_REGIONS.map((region) => ({
          value: region,
          label: t(`settings.petlibro_region_option_${region}`),
        }))}
      />
    </>
  );
};
