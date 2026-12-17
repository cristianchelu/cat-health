import { DEVICE_SIGNAL_KEYS, type DeviceSignal, type DeviceType } from 'shared';

import {
  batterySignal,
  binFullSignal,
  countdownSignal,
  hopperLevelSignal,
  litterLevelSignal,
  percentSignal,
  signalStrengthSignal,
  flagSignal,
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

/** The litter box's `warehouseSurplusGrain`, which tells low from sufficient and nothing else. */
const LITTER_LOW: Readonly<Record<string, boolean>> = {
  LOW: true,
  GOOD: false,
};

function feederSignals({ real }: PetLibroLiveState): DeviceSignal[] {
  const signals: DeviceSignal[] = [];
  if (real.grainOutletState === false) {
    signals.push(
      flagSignal({ key: DEVICE_SIGNAL_KEYS.FOOD_JAM, icon: 'alert' }, true),
    );
  }
  const step = foodStep(real);
  if (step !== undefined) signals.push(hopperLevelSignal(step));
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
  const litterLow =
    real.warehouseSurplusGrain != null
      ? LITTER_LOW[real.warehouseSurplusGrain]
      : undefined;
  if (litterLow !== undefined) signals.push(litterLevelSignal(litterLow));
  signals.push(...upkeepSignals(real));
  if (data.remainingMatDays != null) {
    signals.push(
      countdownSignal(
        { key: DEVICE_SIGNAL_KEYS.DRUM_LINER, icon: 'litter' },
        data.remainingMatDays,
      ),
    );
  }
  if (real.rubbishFullState != null) {
    signals.push(binFullSignal(real.rubbishFullState));
  }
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
