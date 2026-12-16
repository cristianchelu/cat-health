import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { GetDeviceResponseDTO, PetKitDeviceState } from 'shared';
import { cn } from '@/lib/utils';
import './PetKitStatus.css';

interface PetKitStatusProps {
  state: PetKitDeviceState;
  deviceType: GetDeviceResponseDTO['type'];
  className?: string;
}

function isActiveFlag(value: number | null | undefined): boolean {
  return value != null && value !== 0;
}

const PetKitStatus: React.FC<PetKitStatusProps> = ({
  state,
  deviceType,
  className,
}) => {
  const { t } = useTranslation();

  const litterOccupied = isActiveFlag(state.petInTime);
  const feederActive =
    isActiveFlag(state.eating) || isActiveFlag(state.feeding);

  let label: string;
  let value: string;
  let active: boolean;

  if (deviceType === 'litterbox') {
    label = t('devices.petkit.occupancy');
    active = litterOccupied;
    value = litterOccupied
      ? t('devices.petkit.occupied')
      : t('devices.petkit.idle');
  } else if (deviceType === 'feeder') {
    label = t('devices.petkit.activity');
    active = feederActive;
    value = feederActive
      ? t('devices.petkit.active')
      : t('devices.petkit.idle');
  } else {
    label = t('devices.petkit.activity');
    active = litterOccupied || feederActive;
    value = active ? t('devices.petkit.active') : t('devices.petkit.idle');
  }

  return (
    <div className={cn('petkit-status', className)}>
      <div className="petkit-status-row">
        <span className="label">{label}</span>
        <span className={cn('value', active ? 'active' : '')}>{value}</span>
      </div>
    </div>
  );
};

export default PetKitStatus;
