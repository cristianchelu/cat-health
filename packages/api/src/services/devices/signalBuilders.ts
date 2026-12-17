import {
  DEVICE_SIGNAL_KEYS,
  type DeviceSignal,
  type DeviceSignalKey,
  type SignalCategory,
  type SignalIcon,
  type SignalLevelDisplay,
  type SignalSeverity,
  type SignalTextKey,
} from 'shared';
import { rssiBars, type RssiLadder } from './signalStrength.ts';

/**
 * Factories for the signal shapes providers emit repeatedly.
 *
 * Label keys follow `devices.signals.<key>` unless a provider passes one, which
 * it does when the same metric needs different wording in different hardware
 * (a feeder's fill level is a hopper on one product and a bowl on another).
 */

const labelKeyFor = (
  key: DeviceSignalKey,
  override?: SignalTextKey,
): SignalTextKey => override ?? `devices.signals.${key}`;

const clampFill = (fill: number) => Math.min(1, Math.max(0, fill));

interface SignalBase {
  key: DeviceSignalKey;
  icon: SignalIcon;
  labelKey?: SignalTextKey;
  category?: SignalCategory;
}

/** A 0-100 level drawn as a continuous bar. */
export function percentSignal(
  { key, icon, labelKey, category = 'primary' }: SignalBase,
  percent: number,
): DeviceSignal {
  return {
    key,
    label_key: labelKeyFor(key, labelKey),
    value: { kind: 'percent', value: percent },
    display: { kind: 'bar', fill: clampFill(percent / 100) },
    icon,
    category,
    severity: { kind: 'percent', value: percent },
  };
}

/**
 * A countdown in days to something done on a schedule. With the cycle length
 * it draws a bar and carries the fraction of its cycle left; without one, the
 * days left. `onSchedule` in shared scores either.
 */
export function countdownSignal(
  { key, icon, labelKey, category = 'primary' }: SignalBase,
  daysRemaining: number,
  cycleDays?: number,
): DeviceSignal {
  const fraction =
    cycleDays !== undefined && cycleDays > 0
      ? daysRemaining / cycleDays
      : undefined;
  return {
    key,
    label_key: labelKeyFor(key, labelKey),
    value: { kind: 'days', value: daysRemaining },
    display:
      fraction !== undefined
        ? { kind: 'bar', fill: clampFill(fraction) }
        : { kind: 'none' },
    icon,
    category,
    severity:
      fraction !== undefined
        ? { kind: 'ratio', value: fraction }
        : { kind: 'days', value: daysRemaining },
  };
}

/**
 * A metric the device owns but cannot currently read — an em dash on the card.
 *
 * The slot is kept rather than dropped: a bowl lifted off its scale still has
 * a water level, and a card that silently loses the row reads as a device that
 * never had one. Carries no severity, because an unknown is not an alarm — the
 * signal that explains the gap (a missing bowl, a fault) is what scores.
 */
export function unknownSignal({
  key,
  icon,
  labelKey,
  category = 'primary',
}: SignalBase): DeviceSignal {
  return {
    key,
    label_key: labelKeyFor(key, labelKey),
    value: { kind: 'none' },
    display: { kind: 'none' },
    icon,
    category,
  };
}

/** A reading in its own units, such as grams of waste or kilograms of litter. */
export function measureSignal(
  { key, icon, labelKey, category = 'primary' }: SignalBase,
  value: number,
  options: {
    unit?: string;
    decimals?: number;
    /** Drawn against this maximum when the provider knows one. */
    full?: number;
    /**
     * The bar's fraction stated outright, 0..1, for a device that reports its
     * level as well as its weight. Wins over `full`: the device divided
     * against the capacity it holds, and re-deriving the same fraction from a
     * rounded reading would only disagree with it.
     */
    fill?: number;
    severity?: DeviceSignal['severity'];
  } = {},
): DeviceSignal {
  const { unit, decimals, full, fill, severity } = options;
  const fraction = fill ?? (full && full > 0 ? value / full : undefined);
  return {
    key,
    label_key: labelKeyFor(key, labelKey),
    value: { kind: 'number', value, unit, decimals },
    display:
      fraction !== undefined
        ? { kind: 'bar', fill: clampFill(fraction) }
        : { kind: 'none' },
    icon,
    category,
    severity,
  };
}

/**
 * For a sensor that tells two states apart and nothing else, such as litter
 * low or sufficient, or a hopper empty or not: the lower step a sliver of the
 * track, as the device card draws a level's last.
 */
export const TWO_STEP_WEIGHTS: readonly number[] = [5, 95];

/**
 * For a hopper read as empty, low or sufficient. Its sensors sit near the
 * bottom, so empty and low are the last of the track, not two thirds of it.
 */
export const EMPTY_LOW_SUFFICIENT_WEIGHTS: readonly number[] = [5, 20, 75];

/**
 * A level a sensor reports in steps, such as a hopper with a beam at its
 * sufficient line and another in its chute. `step` counts up from empty (0)
 * to `weights.length - 1`, one weight per step for the share of the track it
 * stands for, drawn as `steppedLevel` draws it.
 */
export function steppedLevelSignal(
  { key, icon, labelKey, category = 'primary' }: SignalBase,
  {
    step,
    weights,
    valueKey,
  }: {
    step: number;
    weights: readonly number[];
    valueKey: SignalTextKey;
  },
): DeviceSignal {
  return {
    key,
    label_key: labelKeyFor(key, labelKey),
    value: { kind: 'text', key: valueKey },
    ...steppedLevel(step, weights),
    icon,
    category,
  };
}

/**
 * A step's gauge and its severity, for a whole signal or one half of a split.
 * The empty step keeps one segment lit, so its tone still shows.
 */
export function steppedLevel(
  step: number,
  weights: readonly number[],
): {
  display: Extract<SignalLevelDisplay, { kind: 'segments' }>;
  severity: SignalSeverity;
} {
  return {
    display: {
      kind: 'segments',
      lit: step + 1,
      of: weights.length,
      weights: [...weights],
    },
    severity: {
      kind: 'step',
      value: weights.length > 1 ? step / (weights.length - 1) : 1,
    },
  };
}

/**
 * Something on or off, such as a fault or a pet at the device. Its key names
 * it, so it carries no word of its own; whether it alarms is the key's rule.
 */
export function flagSignal(
  { key, icon, labelKey, category = 'primary' }: SignalBase,
  on: boolean,
): DeviceSignal {
  return {
    key,
    label_key: labelKeyFor(key, labelKey),
    value: { kind: 'flag', on },
    display: { kind: 'none' },
    icon,
    category,
    severity: { kind: 'flag', value: on ? 1 : 0 },
  };
}

/** A state the device names rather than measures, such as a bin's. */
export function statusSignal(
  { key, icon, labelKey, category = 'primary' }: SignalBase,
  valueKey: SignalTextKey,
  faulted: boolean,
): DeviceSignal {
  return {
    key,
    label_key: labelKeyFor(key, labelKey),
    value: { kind: 'text', key: valueKey },
    display: { kind: 'none' },
    icon,
    category,
    severity: { kind: 'flag', value: faulted ? 1 : 0 },
  };
}

/** An informational moment in time. Backfills a slot and never ranks. */
export function timestampSignal(
  { key, icon, labelKey, category = 'primary' }: SignalBase,
  at: Date | string,
): DeviceSignal {
  return {
    key,
    label_key: labelKeyFor(key, labelKey),
    value: {
      kind: 'timestamp',
      value: at instanceof Date ? at.toISOString() : at,
    },
    display: { kind: 'none' },
    icon,
    category,
  };
}

/**
 * Link strength as a bar glyph.
 *
 * The ladder is the caller's to supply and has no default: dBm means the same
 * thing on every radio but bars do not, and only the controller knows which
 * radio it read. Requiring it is what stops the next provider inheriting
 * WiFi's cutoffs for a link that is not WiFi. See `signalStrength.ts`.
 */
export function signalStrengthSignal(
  dbm: number,
  ladder: RssiLadder,
): DeviceSignal {
  return {
    key: DEVICE_SIGNAL_KEYS.SIGNAL_STRENGTH,
    label_key: `devices.signals.${DEVICE_SIGNAL_KEYS.SIGNAL_STRENGTH}`,
    /* The raw reading outlives the binning — the detail page shows dBm. */
    value: { kind: 'number', value: dbm, unit: 'dBm' },
    display: {
      kind: 'segments',
      lit: rssiBars(dbm, ladder),
      of: ladder.length,
    },
    icon: 'signal',
    category: 'drawer',
  };
}

/** Battery is drawn in the drawer and also competes for a meta line. */
export function batterySignal(percent: number): DeviceSignal {
  return percentSignal(
    {
      key: DEVICE_SIGNAL_KEYS.BATTERY,
      icon: 'battery',
      category: 'drawer_ranked',
    },
    Math.round(percent),
  );
}
