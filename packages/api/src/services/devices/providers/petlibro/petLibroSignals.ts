import {
  DEVICE_SIGNAL_KEYS,
  type DeviceSignal,
  type DeviceType,
  type SignalTextKey,
} from 'shared';

import {
  batterySignal,
  countdownSignal,
  EMPTY_LOW_SUFFICIENT_WEIGHTS,
  percentSignal,
  signalStrengthSignal,
  flagSignal,
  statusSignal,
  steppedLevelSignal,
  TWO_STEP_WEIGHTS,
} from '../../signalBuilders.ts';
import { WIFI_RSSI_LADDER } from '../../signalStrength.ts';
import type {
  PetLibroDataRealInfo,
  PetLibroRealInfo,
} from './petlibroSchemas.ts';

/** What the cloud says about a device: its `realInfo`, and its data-side `realInfo` where it is asked for. */
export interface PetLibroLiveState {
  real: PetLibroRealInfo;
  data: PetLibroDataRealInfo;
}

/**
 * The hopper on the empty, low and sufficient track: `surplusGrain` says only
 * whether it holds enough, so it reads sufficient or low and never empty.
 */
function foodStep(info: PetLibroRealInfo): 1 | 2 | undefined {
  if (info.surplusGrain == null) return undefined;
  return info.surplusGrain ? 2 : 1;
}

const FOOD_WORDS = ['food_empty', 'food_low', 'food_sufficient'] as const;

/** The litter box tells low from sufficient and nothing else. */
const LITTER_STEPS: Readonly<
  Record<string, { step: 0 | 1; valueKey: SignalTextKey }>
> = {
  LOW: { step: 0, valueKey: 'devices.signals.values.litter_low' },
  GOOD: { step: 1, valueKey: 'devices.signals.values.litter_sufficient' },
};

function feederSignals({ real }: PetLibroLiveState): DeviceSignal[] {
  const signals: DeviceSignal[] = [];
  if (real.grainOutletState === false) {
    signals.push(
      flagSignal({ key: DEVICE_SIGNAL_KEYS.FOOD_JAM, icon: 'alert' }, true),
    );
  }
  const step = foodStep(real);
  if (step !== undefined) {
    signals.push(
      steppedLevelSignal(
        { key: DEVICE_SIGNAL_KEYS.FEEDER_FILL, icon: 'food' },
        {
          step,
          weights: EMPTY_LOW_SUFFICIENT_WEIGHTS,
          valueKey: `devices.signals.values.${FOOD_WORDS[step]}`,
        },
      ),
    );
  }
  if (real.remainingDesiccantDays != null) {
    signals.push(
      countdownSignal(
        { key: DEVICE_SIGNAL_KEYS.DESICCANT, icon: 'filter' },
        real.remainingDesiccantDays,
        real.changeDesiccantFrequency ?? undefined,
      ),
    );
  }
  return signals;
}

/** The filter and the machine clean, on the countdowns fountains and litter boxes both keep. */
function upkeepSignals(real: PetLibroRealInfo): DeviceSignal[] {
  const signals: DeviceSignal[] = [];
  if (real.remainingReplacementDays != null) {
    signals.push(
      countdownSignal(
        { key: DEVICE_SIGNAL_KEYS.FILTER_LIFE, icon: 'filter' },
        real.remainingReplacementDays,
        real.filterReplacementFrequency ?? undefined,
      ),
    );
  }
  if (real.remainingCleaningDays != null) {
    signals.push(
      countdownSignal(
        { key: DEVICE_SIGNAL_KEYS.DEEP_CLEAN, icon: 'clean' },
        real.remainingCleaningDays,
        real.machineCleaningFrequency ?? undefined,
      ),
    );
  }
  return signals;
}

function fountainSignals({ real }: PetLibroLiveState): DeviceSignal[] {
  const signals: DeviceSignal[] = [];
  if (real.weightPercent != null) {
    signals.push(
      percentSignal(
        { key: DEVICE_SIGNAL_KEYS.WATER_LEVEL, icon: 'water' },
        Math.round(real.weightPercent),
      ),
    );
  }
  return [...signals, ...upkeepSignals(real)];
}

/**
 * The waste bin, which the box judges itself: full or not. A full bin is the
 * waste reading at its threshold.
 */
function wasteSignal(real: PetLibroRealInfo): DeviceSignal | undefined {
  const base: Parameters<typeof statusSignal>[0] = {
    key: DEVICE_SIGNAL_KEYS.WASTE_SINCE_SCOOP,
    icon: 'waste',
  };
  if (real.rubbishFullState == null) return undefined;
  const full = real.rubbishFullState;
  return statusSignal(
    base,
    `devices.signals.values.${full ? 'bin_full' : 'bin_not_full'}`,
    full,
  );
}

/** `powerMode` 1 is mains; any other runs on the backup battery (PETLIBRO API specification). */
const POWER_MODE_MAINS = 1;

/** The backup battery's charge, only while the device runs on it. */
function batteryReading(real: PetLibroRealInfo): DeviceSignal | undefined {
  if (real.powerMode == null || real.powerMode === POWER_MODE_MAINS) {
    return undefined;
  }
  if (real.electricQuantity == null) return undefined;
  return batterySignal(real.electricQuantity);
}

/** Faults earn a line only while the box reports them. */
function faultSignals(real: PetLibroRealInfo): DeviceSignal[] {
  const signals: DeviceSignal[] = [];
  if (real.deviceStoppedWorking === true) {
    signals.push(
      flagSignal({ key: DEVICE_SIGNAL_KEYS.DEVICE_FAULT, icon: 'alert' }, true),
    );
  }
  if (real.rubbishInplaceState === false) {
    signals.push(
      flagSignal({ key: DEVICE_SIGNAL_KEYS.BIN_MISSING, icon: 'alert' }, true),
    );
  }
  if (real.barnDoorError === true) {
    signals.push(
      flagSignal({ key: DEVICE_SIGNAL_KEYS.DOOR_FAULT, icon: 'alert' }, true),
    );
  }
  return signals;
}

function litterBoxSignals({ real, data }: PetLibroLiveState): DeviceSignal[] {
  const signals: DeviceSignal[] = [...faultSignals(real)];
  const litter =
    real.warehouseSurplusGrain != null
      ? LITTER_STEPS[real.warehouseSurplusGrain]
      : undefined;
  if (litter) {
    signals.push(
      steppedLevelSignal(
        { key: DEVICE_SIGNAL_KEYS.LITTER_REMAINING, icon: 'litter' },
        { ...litter, weights: TWO_STEP_WEIGHTS },
      ),
    );
  }
  signals.push(...upkeepSignals(real));
  if (data.remainingMatDays != null) {
    signals.push(
      countdownSignal(
        { key: DEVICE_SIGNAL_KEYS.DRUM_LINER, icon: 'litter' },
        data.remainingMatDays,
      ),
    );
  }
  const waste = wasteSignal(real);
  if (waste) signals.push(waste);
  return signals;
}

const SIGNALS_BY_TYPE: Partial<
  Record<DeviceType, (state: PetLibroLiveState) => DeviceSignal[]>
> = {
  feeder: feederSignals,
  water_fountain: fountainSignals,
  litterbox: litterBoxSignals,
};

/**
 * What the cloud says about a device, as generic signals. Each model's reply
 * also carries fields that belong to another kind (a fountain reports a
 * desiccant countdown), so the device's type picks which are read.
 */
export function petLibroSignals(
  type: DeviceType,
  state: PetLibroLiveState,
): DeviceSignal[] {
  const signals = SIGNALS_BY_TYPE[type]?.(state) ?? [];
  const battery = batteryReading(state.real);
  if (battery) signals.push(battery);
  if (state.real.wifiRssi != null) {
    signals.push(signalStrengthSignal(state.real.wifiRssi, WIFI_RSSI_LADDER));
  }
  return signals;
}
