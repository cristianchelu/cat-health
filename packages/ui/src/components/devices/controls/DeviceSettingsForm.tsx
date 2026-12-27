import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { SettingControl } from 'shared';
import { deviceWriteErrorMessage } from '@/lib/deviceControlErrors';
import { useDraftForm } from '@/hooks/form';
import { useApplyDeviceSettings } from '@/hooks/queries/deviceQueries';
import {
  controlDraftBaseline,
  controlDraftPatch,
} from '@/lib/deviceControlDraft';
import { DeviceSettingsFormView } from './DeviceSettingsFormView';
import { DeviceSettingsSections } from './DeviceSettingsSections';

/**
 * A draft kept beside the device's settings, such as its pet links: drawn
 * above them and saved by the same Save.
 */
export interface SettingsFormPart {
  key: string;
  section: React.ReactNode;
  isDirty: boolean;
  isSaving: boolean;
  /** A message when its last save failed. */
  error: string | null;
  save: () => Promise<void>;
  reset: () => void;
}

interface DeviceSettingsFormProps {
  deviceId: number;
  settings: SettingControl[];
  parts?: SettingsFormPart[];
  onDirtyChange?: (dirty: boolean) => void;
  className?: string;
  accountId?: number;
}

/** Drafts a device's settings locally and sends the changed ones on Save. */
const DeviceSettingsForm: React.FC<DeviceSettingsFormProps> = ({
  deviceId,
  settings,
  parts = [],
  onDirtyChange,
  className,
  accountId,
}) => {
  const { t } = useTranslation();
  const apply = useApplyDeviceSettings(deviceId);
  const [invalidKeys, setInvalidKeys] = React.useState<string[]>([]);

  const baseline = React.useMemo(
    () => controlDraftBaseline(settings),
    [settings],
  );
  const partsDirty = parts.some((part) => part.isDirty);
  const {
    draft,
    patchDraft,
    isDirty: settingsDirty,
    commit,
    requestDiscard,
    discardConfirm,
  } = useDraftForm(baseline, {
    baselineKey: JSON.stringify(baseline),
    hasOtherEdits: partsDirty,
  });
  const isDirty = settingsDirty || partsDirty;

  React.useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  // A discarded draft takes its refused fields with it.
  React.useEffect(() => {
    if (!settingsDirty) setInvalidKeys([]);
  }, [settingsDirty]);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { patch, invalid } = controlDraftPatch(settings, baseline, draft);
    setInvalidKeys(invalid);
    if (invalid.length > 0) return;
    if (Object.keys(patch).length > 0) {
      apply.mutate(patch, { onSuccess: () => commit() });
    }
    for (const part of parts) {
      if (part.isDirty) void part.save().catch(() => undefined);
    }
  };

  const resetParts = () => {
    for (const part of parts) part.reset();
  };

  const settingsError = apply.isError
    ? deviceWriteErrorMessage(apply.error, t, t('devices.controls.save_failed'))
    : null;

  return (
    <DeviceSettingsFormView
      className={className}
      grid={
        <>
          {parts.map((part) => (
            <React.Fragment key={part.key}>{part.section}</React.Fragment>
          ))}
          <DeviceSettingsSections
            settings={settings}
            draft={{ ...baseline, ...draft }}
            onChange={(key, value) => {
              setInvalidKeys((keys) => keys.filter((k) => k !== key));
              patchDraft({ [key]: value });
            }}
            invalidKeys={invalidKeys}
            disabled={apply.isPending}
            accountId={accountId}
          />
        </>
      }
      onSubmit={handleSubmit}
      onCancel={() => requestDiscard(resetParts)}
      isDirty={isDirty}
      isSaving={apply.isPending || parts.some((part) => part.isSaving)}
      error={settingsError ?? parts.find((part) => part.error)?.error ?? null}
      discardConfirm={discardConfirm}
      copy={{
        save: t('common.save'),
        cancel: t('common.cancel'),
      }}
    />
  );
};

export { DeviceSettingsForm, type DeviceSettingsFormProps };
