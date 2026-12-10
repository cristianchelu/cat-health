import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { ThinginoConfigSchema } from 'shared';
import { FormInput } from '@/components/ui/form';
import type { DeviceConfigFieldsProps } from '../deviceConfigTypes.ts';
import { RemoveStoredSecret } from '../shared/RemoveStoredSecret.tsx';
import { useStoredSecret } from '../shared/useStoredSecret.ts';

export const ThinginoDeviceFields: React.FC<DeviceConfigFieldsProps> = ({
  control,
  storedSecrets,
}) => {
  const { t } = useTranslation();
  const token = useStoredSecret({
    control,
    name: 'config.token',
    secret: 'token',
    schema: ThinginoConfigSchema,
    storedSecrets,
  });

  return (
    <>
      <FormInput
        name="config.origin"
        control={control}
        autoComplete="off"
        label={t('settings.camera_origin_label')}
        placeholder={t('settings.camera_origin_placeholder')}
        rules={{ required: true }}
      />
      <FormInput
        name="config.token"
        control={control}
        type="password"
        autoComplete="off"
        label={t('settings.webui_api_key_label')}
        placeholder={
          token.kept ? t('settings.stored_secret_placeholder') : undefined
        }
        rules={token.kept ? undefined : { required: true }}
      />
      {token.removable && <RemoveStoredSecret onRemove={token.remove} />}
    </>
  );
};
