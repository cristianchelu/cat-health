import * as React from 'react';
import type { SignalValue as SignalValueData } from 'shared';
import { DashboardTile } from '@/components/layout/DashboardTile';
import { ResponsiveTileGrid } from '@/components/layout/ResponsiveTileGrid';
import { EntitySensor } from '@/components/devices/entities/EntitySensor';
import { SignalValue } from '@/components/devices/SignalValue';
import { EmptyState } from '@/components/ui/PageState';
import './DeviceSignalsView.css';

export interface DeviceReading {
  key: string;
  label: string;
  value: SignalValueData;
}

interface DeviceSignalsViewProps {
  readings: readonly DeviceReading[];
  /** The device is unreachable, so each value is drawn as unknown. */
  stale: boolean;
  emptyMessage: string;
}

/** Values drawn at headline size; a countdown or a state reads as prose. */
const METRIC_KINDS: ReadonlySet<SignalValueData['kind']> = new Set([
  'percent',
  'number',
]);

/** A device's readings as tiles, for a device no provider draws a view of its own for. */
export const DeviceSignalsView: React.FC<DeviceSignalsViewProps> = ({
  readings,
  stale,
  emptyMessage,
}) => (
  <div className="device-signals-view">
    {readings.length === 0 ? (
      <EmptyState message={emptyMessage} />
    ) : (
      <ResponsiveTileGrid>
        {readings.map((reading) => (
          <DashboardTile
            key={reading.key}
            role="group"
            aria-label={reading.label}
          >
            <EntitySensor
              label={reading.label}
              value={<SignalValue value={reading.value} stale={stale} />}
              valueVariant={
                METRIC_KINDS.has(reading.value.kind) ? 'metric' : 'body'
              }
            />
          </DashboardTile>
        ))}
      </ResponsiveTileGrid>
    )}
  </div>
);
