import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { GetDeviceResponseDTO } from 'shared';
import { DevicePetLinksSection } from '@/components/devices/controls/DevicePetLinksSection';
import {
  DeviceSettingsForm,
  type SettingsFormPart,
} from '@/components/devices/controls/DeviceSettingsForm';
import { useDevicePetLinksDraft } from '@/components/devices/controls/useDevicePetLinksDraft';
import { useProviders } from '@/hooks/queries/deviceQueries';
import { deviceConfigSettings } from '@/lib/deviceDetailsTabs';

interface DeviceSettingsTabProps {
  device: GetDeviceResponseDTO;
  onDirtyChange?: (dirty: boolean) => void;
}

/**
 * The Settings tab of a device whose settings are the device's own, with its
 * pet links above them when its provider keeps links per device.
 */
const DeviceSettingsTab: React.FC<DeviceSettingsTabProps> = ({
  device,
  onDirtyChange,
}) => {
  const { t } = useTranslation();
  const settings = React.useMemo(() => deviceConfigSettings(device), [device]);
  const { data: providers } = useProviders();
  const linksPerDevice =
    providers?.find((provider) => provider.name === device.provider)
      ?.capabilities.pet_link_scope === 'device';
  const petLinks = useDevicePetLinksDraft(device.id, linksPerDevice);

  const parts: SettingsFormPart[] = petLinks.roster
    ? [
        {
          key: 'pet-links',
          section: (
            <DevicePetLinksSection
              roster={petLinks.roster}
              links={petLinks.links}
              onChange={petLinks.setLink}
              disabled={petLinks.isSaving}
            />
          ),
          isDirty: petLinks.isDirty,
          isSaving: petLinks.isSaving,
          error: petLinks.saveFailed
            ? t('devices.pet_links.save_failed')
            : null,
          save: petLinks.save,
          reset: petLinks.reset,
        },
      ]
    : [];

  return (
    <DeviceSettingsForm
      deviceId={device.id}
      settings={settings}
      parts={parts}
      onDirtyChange={onDirtyChange}
      accountId={device.provider_account_id}
    />
  );
};

export default DeviceSettingsTab;
