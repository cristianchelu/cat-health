import { DEVICE_SIGNAL_KEYS, type DeviceSignal, type DeviceType } from 'shared';

import {
  daysRemainingSignal,
  percentSignal,
  signalStrengthSignal,
  statusSignal,
  steppedLevelSignal,
} from '../../signalBuilders.ts';
import { WIFI_RSSI_LADDER } from '../../signalStrength.ts';
import type { PetLibroRealInfo } from './petlibroSchemas.ts';

/**
 * The beams sit near the bottom: empty is the last few grams the chute beam
 * still sees and low the band under the hopper's beam, so the track is not
 * three thirds.
 */
const FOOD_STEP_WEIGHTS = [5, 20, 75];

/**
 * The hopper as its two beams place it: food at the hopper's beam is
 * sufficient, food only in the chute is low, and none in the chute is empty.
 * Undefined when the chute has food but the reply has no hopper beam to say
 * how much.
 */
function foodStep(info: PetLibroRealInfo): 0 | 1 | 2 | undefined {
  if (info.grainOutletState === false) return 0;
  if (info.surplusGrain == null) return undefined;
  return info.surplusGrain ? 2 : 1;
}

const FOOD_WORDS = ['food_empty', 'food_low', 'food_sufficient'] as const;

function feederSignals(info: PetLibroRealInfo): DeviceSignal[] {
  const signals: DeviceSignal[] = [];
  const step = foodStep(info);
  if (step !== undefined) {
    signals.push(
      steppedLevelSignal(
        { key: DEVICE_SIGNAL_KEYS.FEEDER_FILL, icon: 'food' },
        step,
        FOOD_STEP_WEIGHTS,
        `devices.signals.values.${FOOD_WORDS[step]}`,
      ),
    );
  }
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
