import { DEVICE_SIGNAL_KEYS, type DeviceSignal, type DeviceType } from 'shared';

import {
  daysRemainingSignal,
  percentSignal,
  signalStrengthSignal,
  statusSignal,
} from '../../signalBuilders.ts';
import { WIFI_RSSI_LADDER } from '../../signalStrength.ts';
import type { PetLibroRealInfo } from './petlibroSchemas.ts';

/**
 * The hopper sensor's two steps as a gauge. It says only whether food is low,
 * which the feeder-fill score rule, reading percentages, cannot rank; the
 * signal carries no severity rather than a percentage made up for it.
 */
function foodSignal(enough: boolean): DeviceSignal {
  return {
    key: DEVICE_SIGNAL_KEYS.FEEDER_FILL,
    label_key: `devices.signals.${DEVICE_SIGNAL_KEYS.FEEDER_FILL}`,
    value: {
      kind: 'text',
      key: `devices.signals.values.${enough ? 'food_enough' : 'food_low'}`,
    },
    display: { kind: 'segments', lit: enough ? 2 : 1, of: 2 },
    icon: 'food',
    category: 'primary',
  };
}

function feederSignals(info: PetLibroRealInfo): DeviceSignal[] {
  const signals: DeviceSignal[] = [];
  if (info.surplusGrain != null) signals.push(foodSignal(info.surplusGrain));
  if (info.remainingDesiccantDays != null) {
    signals.push(
      daysRemainingSignal(
        { key: DEVICE_SIGNAL_KEYS.DESICCANT, icon: 'filter' },
        info.remainingDesiccantDays,
        info.changeDesiccantFrequency ?? undefined,
      ),
    );
  }
  return signals;
}

function fountainSignals(info: PetLibroRealInfo): DeviceSignal[] {
  const signals: DeviceSignal[] = [];
  if (info.weightPercent != null) {
    signals.push(
      percentSignal(
        { key: DEVICE_SIGNAL_KEYS.WATER_LEVEL, icon: 'water' },
        Math.round(info.weightPercent),
      ),
    );
  }
  if (info.remainingReplacementDays != null) {
    signals.push(
      daysRemainingSignal(
        { key: DEVICE_SIGNAL_KEYS.FILTER_LIFE, icon: 'filter' },
        info.remainingReplacementDays,
        info.filterReplacementFrequency ?? undefined,
      ),
    );
  }
  if (info.remainingCleaningDays != null) {
    signals.push(
      daysRemainingSignal(
        { key: DEVICE_SIGNAL_KEYS.DEEP_CLEAN, icon: 'clean' },
        info.remainingCleaningDays,
        info.machineCleaningFrequency ?? undefined,
      ),
    );
  }
  return signals;
}

/** A full bin is the waste reading at its threshold, which the box decides itself. */
function litterBoxSignals(info: PetLibroRealInfo): DeviceSignal[] {
  if (info.rubbishFullState == null) return [];
  const full = info.rubbishFullState;
  return [
    statusSignal(
      { key: DEVICE_SIGNAL_KEYS.WASTE_SINCE_SCOOP, icon: 'waste' },
      `devices.signals.values.${full ? 'bin_full' : 'bin_not_full'}`,
      full,
    ),
  ];
}

const SIGNALS_BY_TYPE: Partial<
  Record<DeviceType, (info: PetLibroRealInfo) => DeviceSignal[]>
> = {
  feeder: feederSignals,
  water_fountain: fountainSignals,
  litterbox: litterBoxSignals,
};

/**
 * What `realInfo` says about a device, as generic signals. Each model's reply
 * also carries fields that belong to another kind (a fountain reports a
 * desiccant countdown), so the device's type picks which are read.
 */
export function petLibroSignals(
  type: DeviceType,
  info: PetLibroRealInfo,
): DeviceSignal[] {
  const signals = SIGNALS_BY_TYPE[type]?.(info) ?? [];
  if (info.wifiRssi != null) {
    signals.push(signalStrengthSignal(info.wifiRssi, WIFI_RSSI_LADDER));
  }
  return signals;
}
