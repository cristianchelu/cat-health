import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { GetDeviceResponseDTO, PetKitDeviceState } from 'shared';
import { DashboardTile } from '@/components/layout/DashboardTile';
import { ResponsiveTileGrid } from '@/components/layout/ResponsiveTileGrid';
import { EntitySensor } from '@/components/devices/entities/EntitySensor';
import { SectionHeader } from '@/components/ui/SectionHeader';
import {
  coerceEpochDate,
  formatRelativeTimeAgo,
} from '@/lib/formatRelativeTime';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { WebRtcLiveFeedViewer } from '../live/WebRtcLiveFeedViewer';
import PetKitStatus from './PetKitStatus';
import './PetKitView.css';

interface PetKitViewProps {
  deviceId: number;
  deviceType: GetDeviceResponseDTO['type'];
  state?: PetKitDeviceState;
}

export const PetKitView: React.FC<PetKitViewProps> = ({
  deviceId,
  deviceType,
  state,
}) => {
  const { t } = useTranslation();
  const { formatDateTime, dateFnsLocale } = useFormatters();

  if (!state) {
    return (
      <div className="petkit-view">
        <p className="petkit-view-empty">{t('devices.petkit.no_state')}</p>
      </div>
    );
  }

  const refreshedAt = coerceEpochDate(state.lastRefreshedAt);
  const refreshedRelative =
    refreshedAt != null
      ? formatRelativeTimeAgo(refreshedAt, { locale: dateFnsLocale })
      : null;
  const refreshedAbsolute =
    refreshedAt != null ? formatDateTime(refreshedAt) : undefined;

  return (
    <div className="petkit-view">
      <section
        className="petkit-view-section"
        aria-label={t('devices.petkit.section_status')}
      >
        <div className="petkit-view-panel">
          <SectionHeader>{t('devices.petkit.section_status')}</SectionHeader>
          <PetKitStatus state={state} deviceType={deviceType} />
        </div>
      </section>

      {state.hasCamera ? (
        <section
          className="petkit-view-section"
          aria-label={t('devices.petkit.section_live')}
        >
          <div className="petkit-view-panel">
            <SectionHeader>{t('devices.petkit.section_live')}</SectionHeader>
            {/* Keyed so switching devices remounts the viewer instead of
                carrying phase/error state from the previous device. */}
            <WebRtcLiveFeedViewer key={deviceId} deviceId={deviceId} />
          </div>
        </section>
      ) : null}

      {refreshedRelative != null ? (
        <section
          className="petkit-view-section"
          aria-label={t('devices.petkit.section_diagnostics')}
        >
          <div className="petkit-view-panel">
            <SectionHeader>
              {t('devices.petkit.section_diagnostics')}
            </SectionHeader>
            <ResponsiveTileGrid>
              <DashboardTile>
                <EntitySensor
                  label={t('devices.petkit.last_refreshed')}
                  value={refreshedRelative}
                  valueTitle={refreshedAbsolute}
                  valueVariant="body"
                />
              </DashboardTile>
            </ResponsiveTileGrid>
          </div>
        </section>
      ) : null}
    </div>
  );
};
