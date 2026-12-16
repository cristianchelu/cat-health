import * as React from 'react';
import { Callout } from '@/components/ui/Callout';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Spinner } from '@/components/ui/Spinner';
import { cn, getStringValue, isRecord } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Switch } from '@/components/ui/Switch';
import { StatusPill } from '@/components/ui/StatusPill';
import { FormActions } from '@/components/ui/form';
import { EmptyState } from '@/components/ui/PageState';
import {
  CardList,
  CardListContent,
  CardListItem,
} from '@/components/ui/CardList';
import type { DiscoveredDeviceDTO, GetDeviceResponseDTO } from 'shared';
import { DeviceTypeTile } from '@/pages/settings/components/DeviceTypeTile';
import {
  describeCandidates,
  type DiscoveryCandidate,
} from '../importSelection';
import type { ImportableDevice } from '../wizardTypes';
import './DiscoverDevicesStep.css';

interface DiscoverDevicesStepProps {
  accountId: number;
  isDiscovering: boolean;
  discoveredDevices: DiscoveredDeviceDTO[] | undefined;
  existingDevices: GetDeviceResponseDTO[];
  allowsDirectRegistration: boolean;
  /**
   * `multi` imports the whole selection at once; `single` hands one candidate
   * to the provider's registration form.
   */
  selectionMode: 'single' | 'multi';
  isImporting?: boolean;
  importError?: string | null;
  onSelect: (device: ImportableDevice) => void;
  onImport?: (devices: ImportableDevice[]) => void;
  onDirectRegister: () => void;
  onRescan: () => void;
  /** Abandons the wizard. Step-back is the header control. */
  onCancel: () => void;
  /** Offered when importing now is optional (the connect flow). */
  onSkip?: () => void;
}

function discoveredDeviceFallbackLabel(device: DiscoveredDeviceDTO): string {
  if (isRecord(device.config)) {
    const deviceType = getStringValue(device.config, 'device_type');
    if (deviceType) return deviceType;

    const productId = device.config.product_id;
    if (typeof productId === 'number') {
      return String(productId);
    }

    const projectName = getStringValue(device.config, 'projectName');
    if (projectName) return projectName;
  }

  return device.externalId;
}

function discoveredDeviceSubtitle(
  device: DiscoveredDeviceDTO,
  t: TFunction,
): string {
  const parts: string[] = [];

  if (device.modelName?.trim()) {
    parts.push(device.modelName.trim());
  }

  if (device.type) {
    parts.push(t(`device_types.${device.type}`));
  }

  if (parts.length > 0) {
    return parts.join(' · ');
  }

  return discoveredDeviceFallbackLabel(device);
}

const CandidateRow: React.FC<{
  candidate: DiscoveryCandidate;
  selectionMode: 'single' | 'multi';
  selected: boolean;
  /** An import is in flight: the selection it is walking must not change. */
  locked: boolean;
  onToggle: () => void;
  onSelect: () => void;
}> = ({ candidate, selectionMode, selected, locked, onToggle, onSelect }) => {
  const { t } = useTranslation();
  const { device, disabledReason } = candidate;
  const switchId = React.useId();

  const togglable = selectionMode === 'multi' && !disabledReason;

  const content = (
    <CardListContent
      title={device.name}
      description={discoveredDeviceSubtitle(device, t)}
    />
  );

  const trailing =
    disabledReason === 'already-added' ? (
      <StatusPill variant="off">{t('settings.already_added')}</StatusPill>
    ) : disabledReason === 'unsupported' ? (
      <StatusPill variant="off">{t('settings.unsupported')}</StatusPill>
    ) : selectionMode === 'multi' ? (
      <Switch
        id={switchId}
        checked={selected}
        disabled={locked}
        onCheckedChange={onToggle}
        aria-label={t('settings.import_device', { name: device.name })}
      />
    ) : (
      <Button size="sm" variant="secondary" onClick={onSelect}>
        {t('settings.select')}
      </Button>
    );

  return (
    <CardListItem
      icon={<DeviceTypeTile type={device.type} size="sm" />}
      indicator="none"
      trailing={trailing}
      className={cn(
        togglable && 'discover-row--togglable',
        disabledReason && 'discover-row--disabled',
      )}
    >
      {togglable ? (
        <label className="discover-row-hit" htmlFor={switchId}>
          {content}
        </label>
      ) : (
        content
      )}
    </CardListItem>
  );
};

export const DiscoverDevicesStep: React.FC<DiscoverDevicesStepProps> = ({
  accountId,
  isDiscovering,
  discoveredDevices,
  existingDevices,
  allowsDirectRegistration,
  selectionMode,
  isImporting = false,
  importError,
  onSelect,
  onImport,
  onDirectRegister,
  onRescan,
  onCancel,
  onSkip,
}) => {
  const { t } = useTranslation();
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set());

  const candidates = React.useMemo(
    () =>
      describeCandidates(discoveredDevices ?? [], existingDevices, accountId),
    [discoveredDevices, existingDevices, accountId],
  );

  const importable = React.useMemo(
    () => candidates.flatMap((c) => (c.disabledReason ? [] : [c.device])),
    [candidates],
  );

  // Drop ids that no longer appear in the latest scan.
  React.useEffect(() => {
    setSelectedIds((previous) => {
      if (previous.size === 0) return previous;
      const available = new Set(importable.map((device) => device.externalId));
      const next = new Set([...previous].filter((id) => available.has(id)));
      return next.size === previous.size ? previous : next;
    });
  }, [importable]);

  const toggle = (externalId: string) => {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(externalId)) next.delete(externalId);
      else next.add(externalId);
      return next;
    });
  };

  const selectedDevices = importable.filter((device) =>
    selectedIds.has(device.externalId),
  );

  return (
    <div
      className="discover-devices-step"
      data-importing={isImporting || undefined}
    >
      {isDiscovering ? (
        <div className="loading-state">
          <Spinner size={32} />
          <p>{t('settings.scanning')}</p>
        </div>
      ) : candidates.length > 0 ? (
        <CardList className="discover-device-rows">
          {candidates.map((candidate) => (
            <CandidateRow
              key={candidate.device.externalId}
              candidate={candidate}
              selectionMode={selectionMode}
              selected={selectedIds.has(candidate.device.externalId)}
              locked={isImporting}
              onToggle={() => toggle(candidate.device.externalId)}
              onSelect={() => {
                if (!candidate.disabledReason) onSelect(candidate.device);
              }}
            />
          ))}
        </CardList>
      ) : (
        <EmptyState message={t('settings.no_devices_found')} />
      )}

      <div className="discover-tools">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={onRescan}
          disabled={isDiscovering || isImporting}
        >
          {t('settings.rescan')}
        </Button>
        {allowsDirectRegistration && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onDirectRegister}
            disabled={isImporting}
          >
            {t('settings.add_manually')}
          </Button>
        )}
      </div>

      {importError && <Callout message={importError} />}

      {selectionMode === 'multi' ? (
        <FormActions
          onCancel={onSkip ?? onCancel}
          cancelLabel={
            onSkip ? t('settings.skip_for_now') : t('settings.cancel')
          }
          cancelDisabled={isImporting}
          submitLabel={t('settings.import_and_continue')}
          submitType="button"
          onSubmitClick={() => onImport?.(selectedDevices)}
          submitDisabled={selectedDevices.length === 0}
          isSubmitting={isImporting}
          leading={
            importable.length > 0 || isImporting ? (
              <span className="discover-status" role="status">
                {isImporting ? (
                  <>
                    <Spinner size={16} />
                    {t('settings.importing')}
                  </>
                ) : (
                  t('settings.selected_count', {
                    selected: selectedDevices.length,
                    total: importable.length,
                  })
                )}
              </span>
            ) : undefined
          }
        />
      ) : (
        onSkip && (
          <div className="discover-exit">
            <Button type="button" variant="neutral" onClick={onSkip}>
              {t('settings.skip_for_now')}
            </Button>
          </div>
        )
      )}
    </div>
  );
};
