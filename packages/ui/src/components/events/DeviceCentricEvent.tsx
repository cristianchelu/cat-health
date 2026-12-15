import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Brush,
  Power,
  PowerOff,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type {
  DeviceConnectivityEventDataDTO,
  LitterboxMaintenanceEventTypeDTO,
} from 'shared';
import type { TranslationKey } from '@/lib/translationKey';

import type { EventComponentProps } from './types';
import TimelineEventShell from './TimelineEventShell';
import './DeviceCentricEvent.css';

type ConnectivityState = DeviceConnectivityEventDataDTO['state'];

const CONNECTIVITY_ICON: Record<ConnectivityState, React.ElementType> = {
  online: Wifi,
  offline: WifiOff,
  error: AlertTriangle,
};

const CONNECTIVITY_COLOR: Record<ConnectivityState, string> = {
  online: 'var(--color-success)',
  offline: 'var(--color-text-muted)',
  error: 'var(--color-error)',
};

const MAINTENANCE_LABEL_KEY: Record<
  LitterboxMaintenanceEventTypeDTO,
  TranslationKey
> = {
  scoop: 'events.litterbox_maintenance_scoop',
  deep_clean: 'events.litterbox_maintenance_deep_clean',
  litter_change: 'events.litterbox_maintenance_litter_change',
  litter_addition: 'events.litterbox_maintenance_litter_addition',
  lifted: 'events.litterbox_maintenance_lifted',
};

const DeviceConnectivityEventRow: React.FC<EventComponentProps> = (props) => {
  const { t } = useTranslation();
  const connectivity =
    props.event.data.type === 'device_connectivity' ? props.event.data : null;
  if (!connectivity) {
    return null;
  }

  const Icon = CONNECTIVITY_ICON[connectivity.state];
  const titleKey: TranslationKey = `events.device_connectivity_${connectivity.state}`;

  return (
    <TimelineEventShell
      {...props}
      className="device-centric-event"
      icon={<Icon aria-hidden />}
      iconColor={CONNECTIVITY_COLOR[connectivity.state]}
      title={t(titleKey)}
      value={
        connectivity.cause === 'account'
          ? t('events.device_connectivity_via_account')
          : connectivity.previous_state
            ? t(
                `events.device_connectivity_from_${connectivity.previous_state}`,
              )
            : undefined
      }
      valueVariant="default"
      valueClassName="device-centric-event-value"
    />
  );
};

const DeviceEnablementEventRow: React.FC<EventComponentProps> = (props) => {
  const { t } = useTranslation();
  const enablement =
    props.event.data.type === 'device_enablement' ? props.event.data : null;
  if (!enablement) {
    return null;
  }

  const Icon = enablement.enabled ? Power : PowerOff;
  const titleKey = enablement.enabled
    ? 'events.device_enablement_enabled'
    : 'events.device_enablement_disabled';

  return (
    <TimelineEventShell
      {...props}
      className="device-centric-event"
      icon={<Icon aria-hidden />}
      iconColor={
        enablement.enabled ? 'var(--color-success)' : 'var(--color-text-muted)'
      }
      title={t(titleKey)}
      value={
        enablement.cause === 'account'
          ? t('events.device_enablement_via_account')
          : undefined
      }
      valueVariant="default"
      valueClassName="device-centric-event-value"
    />
  );
};

const LitterboxMaintenanceEventRow: React.FC<EventComponentProps> = (props) => {
  const { t } = useTranslation();
  const maintenance =
    props.event.data.type === 'litterbox_maintenance' ? props.event.data : null;
  const maintenanceType = maintenance?.maintenance_type ?? null;
  const litterAmount = maintenance?.litter_amount;

  const detailKey = maintenanceType
    ? MAINTENANCE_LABEL_KEY[maintenanceType]
    : 'events.litterbox_maintenance';

  return (
    <TimelineEventShell
      {...props}
      className="device-centric-event"
      icon={<Brush aria-hidden />}
      iconColor="var(--color-warning)"
      title={t('events.litterbox_maintenance')}
      value={litterAmount != null ? `${litterAmount}g` : t(detailKey)}
      valueVariant="warning"
    />
  );
};

const DeviceCentricEvent: React.FC<EventComponentProps> = (props) => {
  const type = props.event.data?.type;

  if (type === 'device_connectivity') {
    return <DeviceConnectivityEventRow {...props} />;
  }

  if (type === 'device_enablement') {
    return <DeviceEnablementEventRow {...props} />;
  }

  if (type === 'litterbox_maintenance') {
    return <LitterboxMaintenanceEventRow {...props} />;
  }

  return null;
};

export default DeviceCentricEvent;
