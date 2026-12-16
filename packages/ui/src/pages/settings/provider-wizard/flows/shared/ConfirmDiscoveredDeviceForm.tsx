import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { FormField, FormShell, Input } from '@/components/ui/form';
import { useAppForm } from '@/hooks/form';
import { DeviceSummary } from '../../../components/DeviceSummary';
import { RegisterDeviceCard } from './RegisterDeviceCard';
import type { RegisterDeviceFormProps } from '../types';

interface ConfirmDiscoveredDeviceFormValues {
  name: string;
}

interface ConfirmDiscoveredDeviceFormProps extends RegisterDeviceFormProps {
  /** The line above the card, in the provider's words. */
  description: string;
}

/**
 * Registers a discovered cloud device as it was found, asking only for its
 * name. For providers whose discovery already carries everything else.
 */
export const ConfirmDiscoveredDeviceForm: React.FC<
  ConfirmDiscoveredDeviceFormProps
> = ({
  account,
  prefill,
  isSubmitting,
  serverError,
  onSubmitDevice,
  onCancel,
  onDirtyChange,
  description,
}) => {
  const { t } = useTranslation();
  const {
    register,
    handleSubmit,
    formState: { isDirty },
  } = useAppForm<ConfirmDiscoveredDeviceFormValues>({
    defaultValues: {
      name: prefill?.name ?? '',
    },
  });

  React.useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => onDirtyChange?.(false);
  }, [isDirty, onDirtyChange]);

  if (!prefill) {
    return null;
  }

  const onSubmit = handleSubmit(async (data) => {
    await onSubmitDevice({
      provider_account_id: account.id,
      external_id: prefill.externalId,
      name: data.name.trim() || prefill.name,
      type: prefill.type,
      config: prefill.config,
    });
  });

  return (
    <>
      <p className="step-description">{description}</p>

      <FormShell
        onSubmit={onSubmit}
        error={serverError}
        actions={{
          onCancel,
          cancelLabel: t('settings.cancel'),
          submitLabel: isSubmitting
            ? t('settings.registering')
            : t('settings.register_device'),
          isSubmitting,
        }}
      >
        <RegisterDeviceCard
          account={account}
          prefill={prefill}
          type={prefill.type}
        >
          <FormField label={t('settings.device_name_label')}>
            <Input {...register('name', { required: true })} />
          </FormField>

          <DeviceSummary externalId={prefill.externalId} />
        </RegisterDeviceCard>
      </FormShell>
    </>
  );
};
