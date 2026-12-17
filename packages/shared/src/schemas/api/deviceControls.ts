import { Type, type Static } from '@fastify/type-provider-typebox';

/**
 * Device controls: the normalized write side of a device, as signals are its
 * normalized read side. Providers declare what can be written and read it
 * back; consumers only ever see keys, value types and outcomes.
 */

// --- Keys ---

/**
 * Settings the app understands, each with the words its options are labelled
 * by. A provider that binds one of these is saying its setting means exactly
 * this; the client labels it, and internal services may write it.
 */
export const KNOWN_SETTINGS = {
  /** How long a feeder's lid stays open after the pet leaves. */
  lid_close_delay: ['fast', 'normal', 'slow'],
  /** How a feeder's tray is divided, and what each part holds. */
  bowls: ['single', 'split'],
  /** Which identities a device acts for: the pets it opens or records for. */
  pets: [],
} as const;

export type KnownSettingKey = keyof typeof KNOWN_SETTINGS;

/** The names a compartment is labelled by. */
export const COMPARTMENT_NAMES = ['single', 'left', 'right'] as const;
export type CompartmentName = (typeof COMPARTMENT_NAMES)[number];

/** What a compartment can be told it holds. */
export const COMPARTMENT_FIELDS = ['food', 'portion'] as const;
export type CompartmentField = (typeof COMPARTMENT_FIELDS)[number];

/**
 * A compartmented setting's value: which layout, and per compartment the
 * value of each field its layout declares. A food is a catalog food id.
 * Fields are optional because layouts declare different ones; `F` names
 * the fields every layout of a setting declares.
 */
export interface CompartmentsValue<F extends CompartmentField = never> {
  layout: string;
  compartments: Array<
    Record<F, number | null> &
      Partial<Record<Exclude<CompartmentField, F>, number | null>>
  >;
}

/** The value each known setting holds. */
export interface KnownSettingValues {
  lid_close_delay: (typeof KNOWN_SETTINGS)['lid_close_delay'][number];
  /** Every layout of `bowls` declares both fields. */
  bowls: CompartmentsValue<'food' | 'portion'> & {
    layout: (typeof KNOWN_SETTINGS)['bowls'][number];
  };
  /** Identity ids, as the setting's `identities` options name them, sorted. */
  pets: string[];
}

/** A table's own keys, typed as its keys. */
function keysOf<T extends object>(table: T): (keyof T & string)[] {
  return Object.keys(table).filter((key): key is keyof T & string =>
    Object.prototype.hasOwnProperty.call(table, key),
  );
}

const KNOWN_SETTING_KEYS = keysOf(KNOWN_SETTINGS);

/**
 * Actions the app understands, each with its arguments: the words their
 * options are labelled by, or `count` for an argument whose options are
 * numbers the device bounds, labelled by one plural. A device may declare
 * fewer arguments than listed when its hardware leaves nothing to choose.
 */
export const KNOWN_ACTIONS = {
  /** Zero a feeder's scale, for one bowl or all of them. */
  tare: { side: ['left', 'right', 'both'] },
  /** Tell a feeder its food was topped up, clearing an empty it cannot see refilled. */
  food_refilled: {},
  /** Dispense a few portions now, outside the feeding plan. */
  feed: { portions: 'count' },
  /** Start a feeder's desiccant countdown again, once a fresh pack is in. */
  desiccant_replaced: {},
} as const;

export type KnownActionKey = keyof typeof KNOWN_ACTIONS;

const KNOWN_ACTION_KEYS = keysOf(KNOWN_ACTIONS);

type KnownActionArgText = {
  [K in KnownActionKey]: {
    [A in keyof (typeof KNOWN_ACTIONS)[K]]: (typeof KNOWN_ACTIONS)[K][A] extends readonly (infer V extends
      string)[]
      ? `devices.controls.args.${K}.${A & string}.${V}`
      : `devices.controls.args.${K}.${A & string}`;
  }[keyof (typeof KNOWN_ACTIONS)[K]];
}[KnownActionKey];

/**
 * Procedures the app understands: each step in order, with the names of the
 * inputs it takes. A procedure is always known, never device-declared,
 * because its steps carry instructions only the app can word.
 */
export const KNOWN_PROCEDURES = {
  /** Zero an empty scale, then weigh a known weight to set its span. */
  scale_calibration: { zero: [], span: ['known_weight_g'] },
  /** Have the device meet a pet it has not met, so it learns to recognise it. */
  learn_pet: { present: [] },
} as const;

export type KnownProcedureKey = keyof typeof KNOWN_PROCEDURES;

const KNOWN_PROCEDURE_KEYS = keysOf(KNOWN_PROCEDURES);

type KnownProcedureText = {
  [K in KnownProcedureKey]:
    | `devices.controls.procedures.${K}.title`
    | {
        [S in keyof (typeof KNOWN_PROCEDURES)[K]]:
          | `devices.controls.procedures.${K}.steps.${S & string}`
          | `devices.controls.procedures.${K}.inputs.${(typeof KNOWN_PROCEDURES)[K][S] extends readonly (infer I extends string)[] ? I : never}`;
      }[keyof (typeof KNOWN_PROCEDURES)[K]];
}[KnownProcedureKey];

/**
 * A key a device declared itself, labelled by the device. Opaque to everyone
 * but the controller that minted it: nothing outside the provider may parse it
 * or depend on it.
 */
export type DeviceControlKey = `dev:${string}`;

export const isDeviceControlKey = (key: string): key is DeviceControlKey =>
  key.startsWith('dev:') && key.length > 4;

export type SettingKey = KnownSettingKey | DeviceControlKey;
export type ActionKey = KnownActionKey | DeviceControlKey;

const DeviceControlKeySchema = Type.Unsafe<DeviceControlKey>(
  Type.String({ pattern: '^dev:.+$' }),
);

/**
 * Both key schemas are validated against the known keys plus the device-key
 * pattern at runtime; `Unsafe` only names the static type, which TypeBox cannot infer from a union
 * built from an array.
 */
export const SettingKeySchema = Type.Unsafe<SettingKey>(
  Type.Union([
    ...KNOWN_SETTING_KEYS.map((key) => Type.Literal(key)),
    DeviceControlKeySchema,
  ]),
);
export const ActionKeySchema = Type.Unsafe<ActionKey>(
  Type.Union([
    ...KNOWN_ACTION_KEYS.map((key) => Type.Literal(key)),
    DeviceControlKeySchema,
  ]),
);

// --- Labels ---

/** Every i18n key the API sends for a control's label or an option's. */
export type ControlTextKey =
  | `devices.controls.settings.${KnownSettingKey}`
  | {
      [K in KnownSettingKey]: `devices.controls.options.${K}.${(typeof KNOWN_SETTINGS)[K][number]}`;
    }[KnownSettingKey]
  | `devices.controls.actions.${KnownActionKey}`
  | KnownActionArgText
  | KnownProcedureText
  | `devices.controls.compartments.${CompartmentName}`
  | `devices.controls.fields.${CompartmentField}`;

// Built at runtime from the same tables the type is. TypeScript cannot pair
// each key with only its own options inside `flatMap`, so the list is plain
// strings and `ControlLabelSchema` names the static type.
const CONTROL_TEXT_KEYS: string[] = [
  ...KNOWN_SETTING_KEYS.flatMap((key) => [
    `devices.controls.settings.${key}`,
    ...KNOWN_SETTINGS[key].map(
      (value: string) => `devices.controls.options.${key}.${value}`,
    ),
  ]),
  ...KNOWN_ACTION_KEYS.flatMap((key) => {
    const args: Readonly<Record<string, readonly string[] | 'count'>> =
      KNOWN_ACTIONS[key];
    return [
      `devices.controls.actions.${key}`,
      ...Object.entries(args).flatMap(([arg, values]) =>
        values === 'count'
          ? [`devices.controls.args.${key}.${arg}`]
          : values.map(
              (value) => `devices.controls.args.${key}.${arg}.${value}`,
            ),
      ),
    ];
  }),
  ...KNOWN_PROCEDURE_KEYS.flatMap((key) => [
    `devices.controls.procedures.${key}.title`,
    ...Object.entries(KNOWN_PROCEDURES[key]).flatMap(([step, inputs]) => [
      `devices.controls.procedures.${key}.steps.${step}`,
      ...inputs.map(
        (input: string) => `devices.controls.procedures.${key}.inputs.${input}`,
      ),
    ]),
  ]),
  ...COMPARTMENT_NAMES.map(
    (name) => `devices.controls.compartments.${name}` as const,
  ),
  ...COMPARTMENT_FIELDS.map(
    (field) => `devices.controls.fields.${field}` as const,
  ),
];

/**
 * A known setting is labelled by the client's locale, a device key by the
 * device, verbatim.
 */
export const ControlLabelSchema = Type.Union([
  Type.Object({
    i18n: Type.Unsafe<ControlTextKey>(
      Type.Union(CONTROL_TEXT_KEYS.map((key) => Type.Literal(key))),
    ),
    /** For a plural label, such as a `count` argument's option. */
    count: Type.Optional(Type.Integer()),
  }),
  Type.Object({ text: Type.String() }),
]);
export type ControlLabel = Static<typeof ControlLabelSchema>;

// --- Value types ---

export const ControlOptionSchema = Type.Object({
  value: Type.String(),
  label: ControlLabelSchema,
});
export type ControlOption = Static<typeof ControlOptionSchema>;

const NumberValueTypeSchema = Type.Object({
  kind: Type.Literal('number'),
  min: Type.Optional(Type.Number()),
  max: Type.Optional(Type.Number()),
  step: Type.Optional(Type.Number()),
  /** Rendered verbatim after the number, e.g. `g`, `kg`, `s`. */
  unit: Type.Optional(Type.String()),
});

/**
 * A food from the app's catalog, by id, or null for none. `groups` are the
 * coarse groups the device can be told about; the picker offers only those.
 */
const FoodValueTypeSchema = Type.Object({
  kind: Type.Literal('food'),
  groups: Type.Array(
    Type.Union([
      Type.Literal('wet'),
      Type.Literal('dry'),
      Type.Literal('treat'),
    ]),
  ),
});

/**
 * One identity a device can act for, in its provider's terms: a microchip,
 * a collar tag, a face it was shown. `id` is opaque to everyone but the
 * provider, `label` is the provider's own name for it, and `pet_id` is the
 * app pet it is linked to, when it is.
 */
export const IdentityOptionSchema = Type.Object({
  id: Type.String(),
  label: Type.String(),
  pet_id: Type.Union([Type.Number(), Type.Null()]),
});
export type IdentityOption = Static<typeof IdentityOptionSchema>;

/**
 * A set of identities out of the ones the provider knows. Holds their ids.
 * `max` is a limit the device itself enforces.
 */
const IdentitiesValueTypeSchema = Type.Object({
  kind: Type.Literal('identities'),
  options: Type.Array(IdentityOptionSchema),
  max: Type.Optional(Type.Number()),
});

const CompartmentFieldSchema = Type.Object({
  label: ControlLabelSchema,
  type: Type.Union([NumberValueTypeSchema, FoodValueTypeSchema]),
});

/** One way to divide a compartmented device, and what each part takes. */
export const CompartmentLayoutSchema = Type.Object({
  value: Type.String(),
  label: ControlLabelSchema,
  /** One label per compartment; their count is the layout's size. */
  compartments: Type.Array(ControlLabelSchema),
  /** What each compartment of this layout takes; one entry per field. */
  fields: Type.Object({
    food: Type.Optional(CompartmentFieldSchema),
    portion: Type.Optional(CompartmentFieldSchema),
  }),
});
export type CompartmentLayout = Static<typeof CompartmentLayoutSchema>;

/** What a setting holds or an action argument takes, and its bounds. */
export const ControlValueTypeSchema = Type.Union([
  NumberValueTypeSchema,
  Type.Object({ kind: Type.Literal('boolean') }),
  Type.Object({
    kind: Type.Literal('enum'),
    options: Type.Array(ControlOptionSchema),
  }),
  FoodValueTypeSchema,
  IdentitiesValueTypeSchema,
  /**
   * A device divided into parts (a feeder's bowls, a dispenser's hoppers):
   * which layout it is in, and per part the fields that layout declares.
   * Holds a `CompartmentsValue`.
   */
  Type.Object({
    kind: Type.Literal('compartments'),
    layouts: Type.Array(CompartmentLayoutSchema),
  }),
]);
export type ControlValueType = Static<typeof ControlValueTypeSchema>;
export type NumberValueType = Static<typeof NumberValueTypeSchema>;
export type FoodValueType = Static<typeof FoodValueTypeSchema>;
export type IdentitiesValueType = Static<typeof IdentitiesValueTypeSchema>;

// --- Descriptors ---

/**
 * Where a setting lives. A `control` operates the device now and writes as
 * soon as it changes, beside the readings; a `setting` configures how it
 * behaves and joins the draft that the Settings tab's Save commits. Both
 * reach the device the same way.
 */
export const ControlPlacementSchema = Type.Union([
  Type.Literal('control'),
  Type.Literal('setting'),
]);
export type ControlPlacement = Static<typeof ControlPlacementSchema>;

export const ControlGroupSchema = Type.Union([
  Type.Literal('primary'),
  Type.Literal('config'),
  Type.Literal('diagnostic'),
]);
export type ControlGroup = Static<typeof ControlGroupSchema>;

export const SettingDescriptorSchema = Type.Object({
  key: SettingKeySchema,
  label: ControlLabelSchema,
  type: ControlValueTypeSchema,
  placement: ControlPlacementSchema,
  group: ControlGroupSchema,
});
export type SettingDescriptor = Static<typeof SettingDescriptorSchema>;

export const ActionDescriptorSchema = Type.Object({
  key: ActionKeySchema,
  label: ControlLabelSchema,
  args: Type.Record(Type.String(), ControlValueTypeSchema),
  /** The device decides whether this needs a confirmation before it runs. */
  confirm: Type.Boolean(),
  /** False when the device's current state forbids it (resume while running). */
  available: Type.Boolean(),
  group: ControlGroupSchema,
});
export type ActionDescriptor = Static<typeof ActionDescriptorSchema>;

export const ProcedureKeySchema = Type.Unsafe<KnownProcedureKey>(
  Type.Union(KNOWN_PROCEDURE_KEYS.map((key) => Type.Literal(key))),
);

/** One value a procedure step asks for before it runs. */
export const ProcedureInputSchema = Type.Object({
  key: Type.String(),
  label: ControlLabelSchema,
  type: ControlValueTypeSchema,
});
export type ProcedureInput = Static<typeof ProcedureInputSchema>;

export const ProcedureStepSchema = Type.Object({
  key: Type.String(),
  /** What the person does before running the step. */
  instruction: ControlLabelSchema,
  inputs: Type.Array(ProcedureInputSchema),
});
export type ProcedureStep = Static<typeof ProcedureStepSchema>;

/**
 * A known procedure: steps run one at a time, in order, each answering once
 * the device is done with it. There is no session; a step the device cannot
 * take yet is refused by the device.
 */
export const ProcedureDescriptorSchema = Type.Object({
  key: ProcedureKeySchema,
  label: ControlLabelSchema,
  steps: Type.Array(ProcedureStepSchema),
  available: Type.Boolean(),
  group: ControlGroupSchema,
});
export type ProcedureDescriptor = Static<typeof ProcedureDescriptorSchema>;

// --- Outcomes ---

export const WriteFailureReasonSchema = Type.Union([
  /** The command broke a value type's bounds or a provider rule. */
  Type.Literal('invalid'),
  Type.Literal('offline'),
  /** The device accepted it but never confirmed in time; it may have landed. */
  Type.Literal('timeout'),
  /** The device or cloud refused it. */
  Type.Literal('rejected'),
  /** The same write is already in flight and the device cannot tell them apart. */
  Type.Literal('busy'),
  Type.Literal('unknown'),
]);
export type WriteFailureReason = Static<typeof WriteFailureReasonSchema>;

/**
 * Why a write failed, as the settings and action routes answer it. A route
 * answers only once the write is done, so there is no in-between state.
 */
export const WriteFailureSchema = Type.Object({
  statusCode: Type.Number(),
  error: Type.String(),
  message: Type.String(),
  reason: WriteFailureReasonSchema,
});
export type WriteFailureDTO = Static<typeof WriteFailureSchema>;

// --- Read model ---

export const SettingControlSchema = Type.Intersect([
  SettingDescriptorSchema,
  Type.Object({
    /** What the device last reported; null when it has not reported yet. */
    value: Type.Unknown(),
  }),
]);
export type SettingControl = Static<typeof SettingControlSchema>;

export const ActionControlSchema = ActionDescriptorSchema;
export type ActionControl = Static<typeof ActionControlSchema>;

/** Everything a client needs to draw and drive a device's controls. */
export const DeviceControlsSchema = Type.Object({
  settings: Type.Array(SettingControlSchema),
  actions: Type.Array(ActionControlSchema),
  procedures: Type.Array(ProcedureDescriptorSchema),
});
export type DeviceControlsDTO = Static<typeof DeviceControlsSchema>;

// --- Requests and responses ---

export const PatchDeviceSettingsRequestSchema = Type.Record(
  Type.String(),
  Type.Unknown(),
);
export type PatchDeviceSettingsRequestDTO = Static<
  typeof PatchDeviceSettingsRequestSchema
>;

export const RunDeviceActionRequestSchema = Type.Record(
  Type.String(),
  Type.Unknown(),
);
export type RunDeviceActionRequestDTO = Static<
  typeof RunDeviceActionRequestSchema
>;

export const RunProcedureStepRequestSchema = Type.Record(
  Type.String(),
  Type.Unknown(),
);
export type RunProcedureStepRequestDTO = Static<
  typeof RunProcedureStepRequestSchema
>;

/** The answer to a write once the device has it. */
export const DeviceWriteAppliedSchema = Type.Object({
  status: Type.Literal('applied'),
});
export type DeviceWriteAppliedDTO = Static<typeof DeviceWriteAppliedSchema>;
