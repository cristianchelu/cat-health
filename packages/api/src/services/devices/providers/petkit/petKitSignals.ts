import {
  DEVICE_SIGNAL_KEYS,
  type DeviceSignal,
  type DeviceSignalKey,
} from 'shared';

import { PetKitPowerMode } from '../../../../lib/petkit/const/devices.ts';
import type { FeederState } from '../../../../lib/petkit/types/feeder.ts';
import type { LitterState } from '../../../../lib/petkit/types/litter.ts';
import {
  batterySignal,
  binFullSignal,
  countdownSignal,
  flagSignal,
  hopperLevel,
  hopperLevelSignal,
  litterLevelSignal,
  signalStrengthSignal,
  splitSignal,
  type HopperStep,
} from '../../signalBuilders.ts';
import { WIFI_RSSI_LADDER } from '../../signalStrength.ts';

/**
 * Sensors from a PetKit device's detail, as the PetKit app reads them (13.9.2).
 * Only the models the provider supports are covered: the D4H and D4SH feeders
 * and the T5 and T6 litter boxes. The D4 and D3 read `food` on other scales.
 */

type HopperField = 'food' | 'food1' | 'food2';

/**
 * Where each model keeps its hoppers in the detail: the D4H's one as `food`,
 * the D4SH's two as `food1` and `food2`, each reading 0 as empty and 1 as
 * low (PetKit app 13.9.2, the home card's food warnings). A D4SH hopper has
 * no level sensor: it reads empty once a dispense from it finds no food and
 * stays so until the feeder is told it was refilled (`food_refilled`).
 */
const HOPPER_FIELDS: Readonly<Record<string, readonly HopperField[]>> = {
  d4h: ['food'],
  d4sh: ['food1', 'food2'],
};

/** Whether the provider reads this model's hoppers. */
export function hasHoppers(deviceType: string): boolean {
  return Object.hasOwn(HOPPER_FIELDS, deviceType);
}

function hopperStep(value: number | null): HopperStep | undefined {
  if (value == null) return undefined;
  if (value === 0) return 0;
  if (value === 1) return 1;
  return 2;
}

/** Each hopper's step, in order; null for a model without hoppers or a detail that leaves one out. */
export function hopperSteps(
  deviceType: string,
  state: FeederState,
): HopperStep[] | null {
  const fields = HOPPER_FIELDS[deviceType];
  if (!fields) return null;
  const steps = fields.map((field) => hopperStep(state[field]));
  return steps.every((step) => step !== undefined) ? steps : null;
}

/** One hopper, or a dual feeder's two sharing one slot. */
function feederFillSignal(
  deviceType: string,
  state: FeederState,
): DeviceSignal | undefined {
  const steps = hopperSteps(deviceType, state);
  if (!steps) return undefined;
  const [first, second] = steps;
  if (first === undefined) return undefined;
  if (second === undefined) return hopperLevelSignal(first);
  return splitSignal({ key: DEVICE_SIGNAL_KEYS.FEEDER_FILL, icon: 'food' }, [
    { label_key: 'devices.signals.cells.hopper_1', ...hopperLevel(first) },
    { label_key: 'devices.signals.cells.hopper_2', ...hopperLevel(second) },
  ]);
}

/**
 * The app's battery icon for each `batteryPower` step, where 1 and 2 both
 * show a quarter (PetKit app 13.9.2, `D4shHomeDeviceView`).
 */
const BATTERY_PERCENT_BY_STEP = [0, 25, 25, 75, 100];

/** Only while the feeder runs on its battery; on mains it shows none. */
function batteryReading(state: FeederState): DeviceSignal | undefined {
  if (state.pim !== PetKitPowerMode.BATTERY || state.batteryPower == null) {
    return undefined;
  }
  const percent = BATTERY_PERCENT_BY_STEP[state.batteryPower];
  return percent === undefined ? undefined : batterySignal(percent);
}

/**
 * The fault codes the PetKit app names a part for: `blk_d` the door blocked,
 * `blk_f` food jammed. Every other code is a fault it names only in words.
 */
const FAULT_KEYS: Readonly<Record<string, DeviceSignalKey>> = {
  blk_d: DEVICE_SIGNAL_KEYS.DOOR_FAULT,
  blk_f: DEVICE_SIGNAL_KEYS.FOOD_JAM,
};

function faultSignals(errorCode: string | null): DeviceSignal[] {
  if (errorCode == null) return [];
  const key = FAULT_KEYS[errorCode] ?? DEVICE_SIGNAL_KEYS.DEVICE_FAULT;
  return [flagSignal({ key, icon: 'alert' }, true)];
}

function wifiSignal(rssi: number | null): DeviceSignal[] {
  return rssi == null ? [] : [signalStrengthSignal(rssi, WIFI_RSSI_LADDER)];
}

export function feederSignals(
  deviceType: string,
  state: FeederState,
): DeviceSignal[] {
  const signals: DeviceSignal[] = [...faultSignals(state.errorCode)];
  const fill = feederFillSignal(deviceType, state);
  if (fill) signals.push(fill);
  if (state.desiccantLeftDays != null) {
    signals.push(
      countdownSignal(
        { key: DEVICE_SIGNAL_KEYS.DESICCANT, icon: 'filter' },
        state.desiccantLeftDays,
      ),
    );
  }
  const battery = batteryReading(state);
  if (battery) signals.push(battery);
  return [...signals, ...wifiSignal(state.wifiRssi)];
}

/** The N50 on a T5 and the N60 on a T6; a T5's optional N60 waits for signals that can name the part. */
function deodorizerDays(deviceType: string, state: LitterState): number | null {
  if (deviceType === 't5') return state.deodorantLeftDays;
  if (deviceType === 't6') return state.purificationLeftDays;
  return null;
}

export function litterSignals(
  deviceType: string,
  state: LitterState,
): DeviceSignal[] {
  const signals: DeviceSignal[] = [...faultSignals(state.errorCode)];
  /* The app reads a T5's bin as missing whenever `boxState` is not 1; it says nothing of a T6's. */
  if (deviceType === 't5' && state.boxState != null && state.boxState !== 1) {
    signals.push(
      flagSignal({ key: DEVICE_SIGNAL_KEYS.BIN_MISSING, icon: 'alert' }, true),
    );
  }
  if (state.sandLack != null) signals.push(litterLevelSignal(state.sandLack));
  if (state.boxFull != null) signals.push(binFullSignal(state.boxFull));
  const deodorizer = deodorizerDays(deviceType, state);
  if (deodorizer != null) {
    signals.push(
      countdownSignal(
        { key: DEVICE_SIGNAL_KEYS.DEODORIZER, icon: 'clean' },
        deodorizer,
      ),
    );
  }
  return [...signals, ...wifiSignal(state.wifiRssi)];
}
