import type {
  DeviceSignal,
  SignalSeverity,
  SignalTone,
  SignalValue,
} from '../schemas/api/deviceSignals.ts';

/**
 * Urgency scoring for device signals.
 *
 * A signal scores from its own counter: distance to threshold, days to due, or
 * offline duration. The devices grid gives the gauge to the highest-scoring
 * signal and the two meta lines to the next two.
 *
 * Lives in `shared` so providers do not each define their own thresholds, and
 * so notifications score a signal the way the card does.
 *
 * Thresholds read vendor-reported counters and user-set values only.
 * `waste_since_scoop` scores against `device.config.waste_threshold_g`; a
 * device without one reports its weight and takes no urgency band, since a
 * fixed scoop-now weight would be an uncited health band.
 *
 * Where a signal sits inside `calm` is a question of interest, not of alarm.
 * A counter that reads zero when there is nothing to report can hold most of
 * the calm range while still warning only at its own threshold, and it can do
 * that with no threshold configured at all: whether there is waste in the box
 * is knowable from the box alone, and only how much of it is too much needs a
 * number from its owner.
 */

/**
 * The closed vocabulary every provider maps its device onto. Pick the key for
 * what the reading means to the owner, never for what the vendor calls it:
 * the vendor's field name stops at the provider. A reading no key fits gets a
 * new key here, named for the concept rather than the first device to report
 * it; docs/device-signals.md lists the vendor words each key has absorbed.
 */
export const DEVICE_SIGNAL_KEYS = {
  // The device itself.

  /** The device cannot be reached. The app derives it from connectivity; providers never emit it. */
  OFFLINE: 'offline',
  /** When the device was last heard from. The app derives it alongside `offline`. */
  LAST_SEEN: 'last_seen',
  /** Wi-Fi or radio link quality, as bars from the provider's RSSI ladder. */
  SIGNAL_STRENGTH: 'signal_strength',
  /** Battery charge in percent. */
  BATTERY: 'battery',
  /** How full a camera's recording storage is. */
  STORAGE: 'storage',
  /** Whether a camera is recording now, idle, or switched off. */
  RECORDING: 'recording',
  /** Whether pet recognition runs on the device's camera. No provider emits it yet. */
  RECOGNITION: 'recognition',

  // What the device holds: levels that move both ways as the owner refills or empties it.

  /** Water in a fountain's tank or bowl, in percent or the sensor's own steps. */
  WATER_LEVEL: 'water_level',
  /** Food in a feeder's hopper or bowl, in percent or the sensor's own steps. */
  FEEDER_FILL: 'feeder_fill',
  /** Clean litter left in a litter box, as percent of a full load. Not the hopper that refills it. */
  LITTER_REMAINING: 'litter_remaining',
  /** Waste in a litter box's bin since it was last emptied: weight, deposits, or the bin's full and removed states. */
  WASTE_SINCE_SCOOP: 'waste_since_scoop',
  /** Visits since the box was last cleaned, from the device's own counter. */
  VISITS_SINCE_CLEAN: 'visits_since_clean',
  /** When the app last read the device's state from its cloud. */
  LAST_REFRESHED: 'last_refreshed',

  // What is happening at the device right now.

  /** A pet is at the device right now: in the litter box, or eating at the feeder. */
  PET_PRESENT: 'pet_present',
  /** The feeder's motor is putting food out right now. Not a pet eating. */
  DISPENSING: 'dispensing',

  // Done on a schedule: countdowns in days, scored against the device's own cycle where it says what that is.

  /** A fountain's water change, due when the water has stood its interval. Not the filter. */
  WATER_FRESHNESS: 'water_freshness',
  /** A filter that cleans water or air, such as a fountain's cartridge. Not a deodoriser. */
  FILTER_LIFE: 'filter_life',
  /** A feeder's desiccant pack, which keeps dry food dry. */
  DESICCANT: 'desiccant',
  /**
   * A replaceable liner inside a litter box's drum. Not a bin bag, which is
   * often sold as a liner, and not a mat in front of the box.
   */
  DRUM_LINER: 'drum_liner',
  /** A litter box's odour cartridge, counted down in days. Not the litter, and not a filter. */
  DEODORIZER: 'deodorizer',
  /** A full clean of the device, or a full litter change, on its recommended interval. */
  DEEP_CLEAN: 'deep_clean',

  // Faults: on or off, carrying no value of their own. Emit one only for a fault the device names.

  /** The device says it has stopped working, without saying which part failed. */
  DEVICE_FAULT: 'device_fault',
  /** Food is jammed in a feeder's chute or outlet, so it cannot dispense. Not an empty hopper. */
  FOOD_JAM: 'food_jam',
  /** A fountain's pump has failed: run dry, burnt out or blocked. Whether it is switched on is a control, not this. */
  PUMP_FAULT: 'pump_fault',
  /** A door, cover or lid that is open when it should be shut, or whose mechanism reports an error. */
  DOOR_FAULT: 'door_fault',
  /** The bowl is off its scale, so the level it carries cannot be read. */
  BOWL_MISSING: 'bowl_missing',
  /** A litter box's waste bin is out of its place, so waste has nowhere to go. */
  BIN_MISSING: 'bin_missing',
  /**
   * A camera that still answers but produces no video: no live picture,
   * snapshots or recordings. Not recording switched off, which is `recording`.
   */
  VIDEO_FAULT: 'video_fault',
} as const;

/** Urgency of an informational signal. Backfills a slot, never alarms. */
export const BACKFILL_URGENCY = 5;

/** Highest urgency a `calm` signal may reach, keeping calm below `soon`. */
const CALM_CEILING = 44;

/** Where an accumulation's calm band starts once anything is in it. */
const PRESENT_URGENCY = 36;

interface ScoreRule {
  /**
   * Which end of the scale is bad. `lower` for levels and countdowns, `higher`
   * for accumulations such as offline duration.
   */
  direction: 'lower' | 'higher';
  /** Crossing this puts the signal in `now`. */
  now: number;
  /** Crossing this puts the signal in `soon`. Omit for a fault flag. */
  soon?: number;
  nowScore: number;
  soonScore: number;
  /** Calm urgency is `base + slope * value`, clamped to [0, CALM_CEILING]. */
  calm: { base: number; slope: number };
  /**
   * Urgency when the counter reads zero, for an accumulation whose zero means
   * "nothing there". Such a counter starts its calm band near the top rather
   * than ramping into it from the bottom, and this is the reading carved out
   * of that: an empty box has nothing to say, and without the carve-out it
   * would say it loudly.
   */
  emptyScore?: number;
  /**
   * Urgency when the counter reads above zero but has no threshold to score
   * it against. Presence and severity are separate questions: the box weighs
   * what is in it on its own, and only "is that too much" waits on a number
   * its owner has to type. So an unconfigured box still ranks on the thing it
   * knows, and stays `calm` forever because the thing it does not know is
   * exactly the one that would raise a band.
   */
  presenceScore?: number;
  /**
   * Thresholds for a reading in days left, where the rule's own are fractions
   * of a cycle. A countdown whose device does not say how long its cycle is
   * still has a days figure, and this is how far ahead to warn about it. A
   * days reading against a rule without it is not scored.
   */
  days?: Pick<ScoreRule, 'now' | 'soon' | 'calm'>;
}

/**
 * Something done on a schedule: a part replaced, a clean, a water change.
 * Against its own cycle it is due at zero and warns in the last fifth, so a
 * 14-day desiccant and a 90-day filter warn at the same point in their
 * lives, and a 12-hour bowl cycle and a 5-day one share a curve. In days left
 * it warns `soonDays` ahead; without `soonDays` only the cycle is scored.
 * `priority` is its urgency once due, ordering it against the device's other
 * signals.
 */
const onSchedule = (priority: number, soonDays?: number): ScoreRule => ({
  direction: 'lower',
  now: 0,
  soon: 0.2,
  nowScore: priority,
  soonScore: priority - 30,
  calm: { base: priority - 50, slope: -(priority - 50) },
  ...(soonDays !== undefined
    ? {
        days: {
          now: 0,
          soon: soonDays,
          calm: { base: priority - 50, slope: -1 },
        },
      }
    : {}),
});

/**
 * A fault: on or off, with no band between. `priority` orders faults among
 * themselves, all of them above any reading.
 */
const fault = (priority: number): ScoreRule => ({
  direction: 'higher',
  now: 1,
  nowScore: priority,
  soonScore: priority,
  calm: { base: 5, slope: 0 },
});

/**
 * A signal with no rule is a reading that never asks for attention. Storage is
 * one: a camera overwrites its oldest recordings, so a full card is its normal
 * state.
 */
const SCORE_TABLE: Record<string, ScoreRule> = {
  /* Outranks everything else: an unreachable device may have further faults
   * that are no longer being reported. */
  [DEVICE_SIGNAL_KEYS.OFFLINE]: {
    direction: 'higher',
    now: 24,
    soon: 1,
    nowScore: 100,
    soonScore: 70,
    calm: { base: 60, slope: 0 },
  },
  /* A device that says it stopped working may be failing at everything
   * else too, so it outranks any one fault of its parts. */
  [DEVICE_SIGNAL_KEYS.DEVICE_FAULT]: fault(96),
  [DEVICE_SIGNAL_KEYS.DOOR_FAULT]: fault(93),
  [DEVICE_SIGNAL_KEYS.PUMP_FAULT]: fault(95),
  [DEVICE_SIGNAL_KEYS.FOOD_JAM]: fault(95),
  /* Video is the whole job of a camera, so this sits just under a device
   * that says it stopped working. */
  [DEVICE_SIGNAL_KEYS.VIDEO_FAULT]: fault(94),
  /* Ranks above the level it explains: a bowl off the scale reports no level
   * at all, so this is the line that says why the gauge reads nothing. */
  [DEVICE_SIGNAL_KEYS.BOWL_MISSING]: fault(92),
  [DEVICE_SIGNAL_KEYS.BIN_MISSING]: fault(92),
  [DEVICE_SIGNAL_KEYS.WATER_LEVEL]: {
    direction: 'lower',
    now: 10,
    soon: 25,
    nowScore: 90,
    soonScore: 60,
    calm: { base: 40, slope: -0.3 },
  },
  [DEVICE_SIGNAL_KEYS.FILTER_LIFE]: onSchedule(88, 3),
  [DEVICE_SIGNAL_KEYS.FEEDER_FILL]: {
    direction: 'lower',
    now: 10,
    soon: 25,
    nowScore: 85,
    soonScore: 55,
    calm: { base: 35, slope: -0.3 },
  },
  [DEVICE_SIGNAL_KEYS.BATTERY]: {
    direction: 'lower',
    now: 10,
    soon: 20,
    nowScore: 82,
    soonScore: 52,
    calm: { base: 30, slope: -0.25 },
  },
  /*
   * Severity is a ratio against the user's configured threshold.
   *
   * Its calm band starts high, just under `soon`: waste in the box is what
   * the box is for, and a single deposit is a thing its owner will deal with
   * today, while the counters around it — litter at half, a deep clean three
   * weeks out — are slow drains nobody acts on this morning. So anything in
   * the box leads the card well before there is enough to warn about, and the
   * ramp across the band still orders two dirty boxes by how dirty they are.
   */
  [DEVICE_SIGNAL_KEYS.WASTE_SINCE_SCOOP]: {
    direction: 'higher',
    now: 1,
    soon: 0.75,
    nowScore: 80,
    soonScore: 50,
    calm: { base: PRESENT_URGENCY, slope: 10 },
    emptyScore: 0,
    presenceScore: PRESENT_URGENCY,
  },
  /*
   * Percent of a full box rather than kilograms left, so one band fits every
   * box: a full load is whatever its owner pours in, and 1.5 kg is a
   * comfortable depth in one box and nearly bare in another. The percentage
   * exists only once that full weight is known, and until it is the provider
   * emits no litter signal at all.
   */
  [DEVICE_SIGNAL_KEYS.LITTER_REMAINING]: {
    direction: 'lower',
    now: 10,
    soon: 25,
    nowScore: 78,
    soonScore: 48,
    calm: { base: 28, slope: -0.28 },
  },
  [DEVICE_SIGNAL_KEYS.DESICCANT]: onSchedule(74, 3),
  [DEVICE_SIGNAL_KEYS.DRUM_LINER]: onSchedule(72, 3),
  [DEVICE_SIGNAL_KEYS.DEODORIZER]: onSchedule(70, 3),
  [DEVICE_SIGNAL_KEYS.DEEP_CLEAN]: onSchedule(76, 2),
  /* Only against its cycle: days left mean nothing without the interval. */
  [DEVICE_SIGNAL_KEYS.WATER_FRESHNESS]: onSchedule(75),
};

export interface SignalScore {
  tone: SignalTone;
  urgency: number;
  /**
   * The table read this signal. An unscored one — a timestamp, a bare count —
   * only backfills a slot, and the card sorts it below anything the table
   * could read.
   */
  measured: boolean;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/**
 * Position within a band, 0 at the near edge and 1 at the far side. Orders two
 * signals that resolve to the same tone.
 */
function bandDepth(
  value: number,
  edge: number,
  farSide: number,
  direction: ScoreRule['direction'],
): number {
  const span = Math.max(Math.abs(edge - farSide), 1);
  const distance = direction === 'lower' ? edge - value : value - edge;
  return clamp(distance / span, 0, 1);
}

/** Urgency added across the width of a band. */
const BAND_RAMP = 9;

const BACKFILL: SignalScore = {
  tone: 'calm',
  urgency: BACKFILL_URGENCY,
  measured: false,
};

/** A counter reporting something rather than nothing. */
function readsAboveZero(value?: SignalValue): boolean {
  if (value === undefined) return false;
  return (
    (value.kind === 'number' || value.kind === 'percent') && value.value > 0
  );
}

/**
 * A stepped sensor's own steps stand in for the rule's thresholds: its empty
 * step is `now`, its full one calm, and any step between them `soon`, so a
 * sensor that tells only empty from full is red or green. The rule still
 * sets how urgent each band is against other signals.
 */
function scoreStep(rule: ScoreRule, position: number): SignalScore {
  if (position <= 0) {
    return { tone: 'now', urgency: rule.nowScore, measured: true };
  }
  if (position < 1) {
    return { tone: 'soon', urgency: rule.soonScore, measured: true };
  }
  return {
    tone: 'calm',
    urgency: clamp(rule.calm.base, 0, CALM_CEILING),
    measured: true,
  };
}

export function scoreDeviceSignal(signal: {
  key: string;
  value?: SignalValue;
  severity?: SignalSeverity;
}): SignalScore {
  const rule = SCORE_TABLE[signal.key];
  const severity = signal.severity;

  if (!rule) return BACKFILL;

  if (!severity) {
    /* Nothing to score the reading against, so no band — but an accumulation
     * that reads above zero has still told us the one thing that ranks it. */
    return rule.presenceScore !== undefined && readsAboveZero(signal.value)
      ? { tone: 'calm', urgency: rule.presenceScore, measured: true }
      : BACKFILL;
  }

  if (severity.kind === 'step') return scoreStep(rule, severity.value);

  const thresholds = severity.kind === 'days' ? rule.days : rule;
  if (!thresholds) return BACKFILL;

  const { value } = severity;
  const { direction, nowScore, soonScore } = rule;
  const { now, soon, calm } = thresholds;
  const worseOrEqual = (threshold: number) =>
    direction === 'lower' ? value <= threshold : value >= threshold;

  if (worseOrEqual(now)) {
    /* A fault flag has no band width, so its depth collapses to zero. */
    const depth = bandDepth(value, now, soon ?? now, direction);
    return {
      tone: 'now',
      urgency: clamp(nowScore + depth * BAND_RAMP, 0, 100),
      measured: true,
    };
  }

  if (soon !== undefined && worseOrEqual(soon)) {
    const depth = bandDepth(value, soon, now, direction);
    return {
      tone: 'soon',
      urgency: clamp(soonScore + depth * BAND_RAMP, 0, 100),
      measured: true,
    };
  }

  if (rule.emptyScore !== undefined && value <= 0) {
    return { tone: 'calm', urgency: rule.emptyScore, measured: true };
  }

  return {
    tone: 'calm',
    urgency: clamp(calm.base + calm.slope * value, 0, CALM_CEILING),
    measured: true,
  };
}

/** The worst tone across a device's signals, or null when everything is calm. */
export function deviceAttentionTone(
  signals: readonly DeviceSignal[],
): Exclude<SignalTone, 'calm'> | null {
  let worst: Exclude<SignalTone, 'calm'> | null = null;
  for (const signal of signals) {
    const { tone } = scoreDeviceSignal(signal);
    if (tone === 'now') return 'now';
    if (tone === 'soon') worst = 'soon';
  }
  return worst;
}
