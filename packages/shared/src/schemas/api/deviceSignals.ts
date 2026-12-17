import { Type, type Static } from '@fastify/type-provider-typebox';

import { DEVICE_SIGNAL_KEYS } from '../../deviceSignals/scoring.ts';

/**
 * A device signal: one normalized reading of device health.
 *
 * Providers extract signals, and are the only code that knows vendor field
 * names. Consumers work off this shape.
 *
 * Values are typed rather than formatted because number and date formatting is
 * regional and resolved on the client. Signals carry no urgency score because
 * scoring is a single shared table, `scoreDeviceSignal`.
 */

export const SignalToneSchema = Type.Union([
  Type.Literal('calm'),
  Type.Literal('soon'),
  Type.Literal('now'),
]);
export type SignalTone = Static<typeof SignalToneSchema>;

/** Closed union so the client icon map is exhaustive and cannot render blank. */
export const SignalIconSchema = Type.Union([
  Type.Literal('water'),
  Type.Literal('drop'),
  Type.Literal('filter'),
  Type.Literal('pump'),
  Type.Literal('litter'),
  Type.Literal('scoop'),
  Type.Literal('waste'),
  Type.Literal('clean'),
  Type.Literal('food'),
  Type.Literal('scale'),
  Type.Literal('clock'),
  Type.Literal('battery'),
  Type.Literal('signal'),
  Type.Literal('recognition'),
  Type.Literal('camera'),
  Type.Literal('alert'),
  Type.Literal('check'),
]);
export type SignalIcon = Static<typeof SignalIconSchema>;

// --- Value ---

export type DeviceSignalKey =
  (typeof DEVICE_SIGNAL_KEYS)[keyof typeof DEVICE_SIGNAL_KEYS];

/** The words a signal's value can be, where a device names a state. */
export const SIGNAL_VALUE_WORDS = [
  'never_seen',
  'recording_on',
  'recording_idle',
  'recording_off',
  'food_sufficient',
  'food_low',
  'food_empty',
  'bin_full',
  'bin_not_full',
  'litter_sufficient',
  'litter_low',
] as const;
export type SignalValueWord = (typeof SIGNAL_VALUE_WORDS)[number];

/** What a split's cells are labelled: a bowl by the food it holds, or a hopper by its place. */
export const SIGNAL_CELL_LABELS = [
  'food_wet',
  'food_dry',
  'bowl',
  'hopper_1',
  'hopper_2',
] as const;
export type SignalCellLabel = (typeof SIGNAL_CELL_LABELS)[number];

/**
 * Every i18n key the API sends for the client to translate. A closed set, so
 * the API cannot emit a key the client does not know, and the client's `t()`
 * checks each member against its locale.
 */
export type SignalTextKey =
  | `devices.signals.${DeviceSignalKey}`
  | `devices.signals.values.${SignalValueWord}`
  | `devices.signals.cells.${SignalCellLabel}`;

const SIGNAL_TEXT_KEYS: SignalTextKey[] = [
  ...Object.values(DEVICE_SIGNAL_KEYS).map(
    (key) => `devices.signals.${key}` as const,
  ),
  ...SIGNAL_VALUE_WORDS.map(
    (word) => `devices.signals.values.${word}` as const,
  ),
  ...SIGNAL_CELL_LABELS.map(
    (label) => `devices.signals.cells.${label}` as const,
  ),
];

/**
 * Validated against the full list at runtime; `Unsafe` only names the static
 * type, which TypeBox cannot infer from a union built from an array.
 */
export const SignalTextKeySchema = Type.Unsafe<SignalTextKey>(
  Type.Union(SIGNAL_TEXT_KEYS.map((key) => Type.Literal(key))),
);

/**
 * What the signal reads, typed so the client formats it regionally.
 * `text` carries an i18n key; the API ships no user-visible English.
 */
export const SignalValueSchema = Type.Union([
  Type.Object({
    kind: Type.Literal('number'),
    value: Type.Number(),
    /** Rendered verbatim after the number, e.g. `g`, `kg`, `ml`. */
    unit: Type.Optional(Type.String()),
    decimals: Type.Optional(Type.Number()),
  }),
  Type.Object({ kind: Type.Literal('percent'), value: Type.Number() }),
  /** Negative means overdue. */
  Type.Object({ kind: Type.Literal('days'), value: Type.Number() }),
  Type.Object({ kind: Type.Literal('timestamp'), value: Type.String() }),
  Type.Object({
    kind: Type.Literal('text'),
    key: SignalTextKeySchema,
    params: Type.Optional(Type.Record(Type.String(), Type.String())),
  }),
  /**
   * On or off: a fault happening, a pet at the device. The signal's key names
   * what is on, so the value carries no word of its own.
   */
  Type.Object({ kind: Type.Literal('flag'), on: Type.Boolean() }),
  /** Nothing to say — renders as an em dash. Offline devices use this. */
  Type.Object({ kind: Type.Literal('none') }),
]);
export type SignalValue = Static<typeof SignalValueSchema>;

// --- Severity ---

/**
 * The counter the score table reads, normalized to a unit it understands.
 * Omitted for informational signals such as last dispensed or next feed, which
 * backfill meta lines and never take the gauge.
 */
export const SignalSeveritySchema = Type.Object({
  kind: Type.Union([
    /** 0..100 */
    Type.Literal('percent'),
    /** Days remaining; negative is overdue. */
    Type.Literal('days'),
    /** Hours elapsed. */
    Type.Literal('hours'),
    /**
     * 0..1+ of a threshold or interval; the key's score rule says which end
     * is bad. Waste accumulates toward 1, freshness drains toward 0.
     */
    Type.Literal('ratio'),
    /** The signal's own units, with the score table's thresholds in the same. */
    Type.Literal('absolute'),
    /** 0 or 1 — a fault is either present or it isn't. */
    Type.Literal('flag'),
    /**
     * Where a sensor that reports in steps stands, from its empty step (0)
     * to its full one (1). The device placed the steps, so they are the
     * thresholds.
     */
    Type.Literal('step'),
  ]),
  value: Type.Number(),
});
export type SignalSeverity = Static<typeof SignalSeveritySchema>;

// --- Display ---

/**
 * The gauge vocabulary, fixed at five kinds. A signal declares how it can be
 * drawn, so a provider whose sensor fits an existing kind needs no client
 * change.
 */

export const SignalPipToneSchema = Type.Union([
  Type.Literal('urination'),
  Type.Literal('defecation'),
  Type.Literal('unknown'),
]);
export type SignalPipTone = Static<typeof SignalPipToneSchema>;

/** Continuous bar: drawer %, water %, filter life, storage. */
const SignalBarDisplaySchema = Type.Object({
  kind: Type.Literal('bar'),
  fill: Type.Number(),
});

/** Beam sensors, which resolve only to Normal, Low or Empty. */
const SignalSegmentsDisplaySchema = Type.Object({
  kind: Type.Literal('segments'),
  lit: Type.Number(),
  of: Type.Number(),
  /**
   * Relative track width per segment, defaulting to even. Steps are not
   * always equal shares of the thing measured: a hopper's beams sit near the
   * base, so its "empty" step is the last few grams rather than a third of
   * the tank, and drawing it as a third overstates what is left. Only the
   * controller knows where its sensor's steps actually fall, so it is the
   * one that says — an evenly-stepped scale such as an RSSI ladder omits it.
   */
  weights: Type.Optional(Type.Array(Type.Number())),
});

/** How a level is drawn: a bar, or the sensor's own steps. */
export const SignalLevelDisplaySchema = Type.Union([
  SignalBarDisplaySchema,
  SignalSegmentsDisplaySchema,
]);
export type SignalLevelDisplay = Static<typeof SignalLevelDisplaySchema>;

/** One half of a split: its own reading, gauge and score. */
export const SignalSplitCellSchema = Type.Object({
  label_key: SignalTextKeySchema,
  value: SignalValueSchema,
  display: SignalLevelDisplaySchema,
  /** Each half is scored on its own: one empty bowl beside a full one is a real alarm. */
  severity: Type.Optional(SignalSeveritySchema),
});
export type SignalSplitCell = Static<typeof SignalSplitCellSchema>;

export const SignalDisplaySchema = Type.Union([
  SignalBarDisplaySchema,
  SignalSegmentsDisplaySchema,
  /** Deposit pips in visit order; `of` is the track length. */
  Type.Object({
    kind: Type.Literal('pips'),
    of: Type.Number(),
    pips: Type.Array(SignalPipToneSchema),
  }),
  /**
   * Two readings of one thing sharing one slot: a dual-bowl scale's bowls, a
   * dual-hopper feeder's hoppers.
   */
  Type.Object({
    kind: Type.Literal('split'),
    cells: Type.Array(SignalSplitCellSchema, { minItems: 2, maxItems: 2 }),
  }),
  /** No gauge. Text statuses, and the empty track shown when offline. */
  Type.Object({ kind: Type.Literal('none') }),
]);
export type SignalDisplay = Static<typeof SignalDisplaySchema>;

// --- Signal ---

export const SignalCategorySchema = Type.Union([
  /** Competes for the gauge and the two meta lines. */
  Type.Literal('primary'),
  /** Status drawer only, never ranked into a slot. RSSI and AI recognition. */
  Type.Literal('drawer'),
  /**
   * Drawn in the drawer and also ranked for a slot. Battery is the case: the
   * drawer cell is always present, and a low battery also earns a meta line.
   */
  Type.Literal('drawer_ranked'),
]);
export type SignalCategory = Static<typeof SignalCategorySchema>;

export const DeviceSignalSchema = Type.Object({
  /** Stable metric id, and the key into the score table. */
  key: Type.String(),
  label_key: SignalTextKeySchema,
  value: SignalValueSchema,
  display: SignalDisplaySchema,
  icon: SignalIconSchema,
  category: SignalCategorySchema,
  severity: Type.Optional(SignalSeveritySchema),
});
export type DeviceSignal = Static<typeof DeviceSignalSchema>;
