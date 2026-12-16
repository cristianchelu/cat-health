import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmDiscoveredDeviceForm } from '../shared/ConfirmDiscoveredDeviceForm';
import type { RegisterDeviceFormProps } from '../types';

export const PetLibroRegisterDeviceForm: React.FC<RegisterDeviceFormProps> = (
  props,
) => {
  const { t } = useTranslation();
  return (
    <ConfirmDiscoveredDeviceForm
      {...props}
      description={t('settings.petlibro_confirm_device_details')}
    />
  );
};
