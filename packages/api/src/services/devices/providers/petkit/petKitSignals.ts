import {
  DEVICE_SIGNAL_KEYS,
  type DeviceSignal,
  type SignalTextKey,
} from 'shared';

import type { FeederState } from '../../../../lib/petkit/types/feeder.ts';
import type { LitterState } from '../../../../lib/petkit/types/litter.ts';
import {
  batterySignal,
  countdownSignal,
  flagSignal,
  LOW_OR_SUFFICIENT_WEIGHTS,
  signalStrengthSignal,
  statusSignal,
  steppedLevelSignal,
} from '../../signalBuilders.ts';
import { WIFI_RSSI_LADDER } from '../../signalStrength.ts';

/**
 * Sensors from a PetKit device's detail, as the PetKit app reads them (13.9.2).
 * Only the models the provider supports are covered: the D4H and D4SH feeders
 * and the T5 and T6 litter boxes. The D4 and D3 read `food` on other scales.
 */

type HopperStep = 0 | 1 | 2;

const FOOD_WORDS = ['food_empty', 'food_low', 'food_sufficient'] as const;

/** PetKit does not say where its food sensor sits, so the steps are drawn evenly. */
const HOPPER_STEP_WEIGHTS = [1, 1, 1];

/**
 * A hopper on the empty, low and sufficient scale. A D4H's `food` and each of
 * a D4SH's `food1` and `food2` read 0 as empty and 1 as low; the app warns on
 * nothing else.
 */
function hopperStep(value: number | null): HopperStep | undefined {
  if (value == null) return undefined;
  if (value === 0) return 0;
  if (value === 1) return 1;
  return 2;
}

function foodWord(step: HopperStep): SignalTextKey {
  return `devices.signals.values.${FOOD_WORDS[step]}`;
}

/** One hopper as a stepped level. */
function singleHopperSignal(step: HopperStep): DeviceSignal {
  return steppedLevelSignal(
    { key: DEVICE_SIGNAL_KEYS.FEEDER_FILL, icon: 'food' },
    { step, weights: HOPPER_STEP_WEIGHTS, valueKey: foodWord(step) },
  );
}

/** Two hoppers sharing one slot, as a dual-bowl scale's bowls do. */
function dualHopperSignal(steps: [HopperStep, HopperStep]): DeviceSignal {
  const cell = (step: HopperStep, labelKey: SignalTextKey) => ({
    label_key: labelKey,
    value: { kind: 'text' as const, key: foodWord(step) },
    fill: step / 2,
  });
  return {
    key: DEVICE_SIGNAL_KEYS.FEEDER_FILL,
    label_key: `devices.signals.${DEVICE_SIGNAL_KEYS.FEEDER_FILL}`,
    value: { kind: 'none' },
    display: {
      kind: 'split',
      cells: [
        cell(steps[0], 'devices.signals.values.hopper_1'),
        cell(steps[1], 'devices.signals.values.hopper_2'),
      ],
    },
    icon: 'food',
    category: 'primary',
    severity: { kind: 'step', value: Math.min(...steps) / 2 },
  };
}

function feederFillSignal(
  deviceType: string,
  state: FeederState,
): DeviceSignal | undefined {
  if (deviceType === 'd4sh') {
    const first = hopperStep(state.food1);
    const second = hopperStep(state.food2);
    if (first === undefined || second === undefined) return undefined;
    return dualHopperSignal([first, second]);
  }
  if (deviceType !== 'd4h') return undefined;
  const step = hopperStep(state.food);
  return step === undefined ? undefined : singleHopperSignal(step);
}

/** The app's battery icon for each `batteryPower` step: 1 and 2 both show a quarter. */
const BATTERY_PERCENT_BY_STEP = [0, 25, 25, 75, 100];

/** On battery, where `pim` is 2; a feeder on mains shows no battery. */
function batteryReading(state: FeederState): DeviceSignal | undefined {
  if (state.pim !== 2 || state.batteryPower == null) return undefined;
  const percent = BATTERY_PERCENT_BY_STEP[state.batteryPower];
  return percent === undefined ? undefined : batterySignal(percent);
}

/** The app pictures `blk_d` as the door blocked; every other code is a fault it names only in words. */
const DOOR_BLOCKED = 'blk_d';

function faultSignals(errorCode: string | null): DeviceSignal[] {
  if (errorCode == null) return [];
  const key =
    errorCode === DOOR_BLOCKED
      ? DEVICE_SIGNAL_KEYS.DOOR_FAULT
      : DEVICE_SIGNAL_KEYS.DEVICE_FAULT;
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
  if (state.sandLack != null) {
    const step = state.sandLack ? 0 : 1;
    signals.push(
      steppedLevelSignal(
        { key: DEVICE_SIGNAL_KEYS.LITTER_REMAINING, icon: 'litter' },
        {
          step,
          weights: LOW_OR_SUFFICIENT_WEIGHTS,
          valueKey: state.sandLack
            ? 'devices.signals.values.litter_low'
            : 'devices.signals.values.litter_sufficient',
        },
      ),
    );
  }
  if (state.boxFull != null) {
    signals.push(
      statusSignal(
        { key: DEVICE_SIGNAL_KEYS.WASTE_SINCE_SCOOP, icon: 'waste' },
        state.boxFull
          ? 'devices.signals.values.bin_full'
          : 'devices.signals.values.bin_not_full',
        state.boxFull,
      ),
    );
  }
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
