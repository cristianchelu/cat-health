import {
  Type,
  type Static,
  type TObject,
  type TProperties,
  type TSchema,
} from '@fastify/type-provider-typebox';
import { parseWithSchema } from '../runtimeSchema.ts';
import {
  EnergyPlanSchema,
  FoodBandSettingSchema,
  WaterBandSettingSchema,
  WaterPlanSchema,
} from './dietaryNeeds.ts';

export const LitterboxUseEliminationTypeSchema = Type.Union([
  Type.Literal('urination'),
  Type.Literal('defecation'),
  Type.Literal('both'),
  Type.Literal('no_elimination'),
  Type.Literal('unknown'),
]);
export type LitterboxUseEliminationType = Static<
  typeof LitterboxUseEliminationTypeSchema
>;

export function parseLitterboxUseEliminationType(
  raw: unknown,
): LitterboxUseEliminationType | null {
  return parseWithSchema(LitterboxUseEliminationTypeSchema, raw) ?? null;
}

export const LitterboxAnalysisStatePeriodSchema = Type.Object({
  state: Type.String(),
  start: Type.Number(),
  end: Type.Number(),
  elimination_type: Type.Optional(
    Type.Union([Type.Literal('urination'), Type.Literal('defecation')]),
  ),
});
export type LitterboxAnalysisStatePeriodDTO = Static<
  typeof LitterboxAnalysisStatePeriodSchema
>;

export const LitterboxBoutAnnotationSchema = Type.Object({
  bout_index: Type.Number(),
  t_start_s: Type.Number(),
  t_end_s: Type.Number(),
  bout_type: Type.Union([
    Type.Literal('urination'),
    Type.Literal('defecation'),
    Type.Literal('unknown'),
  ]),
});
export type LitterboxBoutAnnotationDTO = Static<
  typeof LitterboxBoutAnnotationSchema
>;

export const LitterboxAnnotationSchema = Type.Object({
  bouts: Type.Array(LitterboxBoutAnnotationSchema),
  /** When true, omit from human-reviewed export / training fixtures (bad data). */
  excluded: Type.Optional(Type.Boolean()),
});
export type LitterboxAnnotationDTO = Static<typeof LitterboxAnnotationSchema>;

export const WeightMeasurementEventDataSchema = Type.Object({
  type: Type.Literal('weight_measurement'),
  weight: Type.Number(),
});
export type WeightMeasurementEventDataDTO = Static<
  typeof WeightMeasurementEventDataSchema
>;

export const WaterIntakeEventDataSchema = Type.Object({
  type: Type.Literal('water_intake'),
  amount: Type.Number(),
  duration: Type.Optional(Type.Number()),
  source: Type.Optional(
    Type.Union([Type.Literal('drinking'), Type.Literal('food')]),
  ),
  raw_amount: Type.Optional(Type.Number()),
  excluded_amount: Type.Optional(Type.Number()),
  filtered: Type.Optional(Type.Boolean()),
});
export type WaterIntakeEventDataDTO = Static<typeof WaterIntakeEventDataSchema>;

/**
 * The verdict the litterbox firmware reached on its own, kept beside the
 * server's so the two can be diffed per visit. Present only on visits that
 * arrived as a device record (raw_data v3).
 */
export const LitterboxDeviceVerdictSchema = Type.Object({
  /** The device's event start, epoch seconds on its clock. */
  visit_id: Type.Number(),
  elimination_type: LitterboxUseEliminationTypeSchema,
  /** Slot in the device's cat weight table; -1 when it matched none. */
  cat_index: Type.Number(),
  cat_weight: Type.Number(),
  waste_weight: Type.Number(),
  segments: Type.Array(LitterboxAnalysisStatePeriodSchema),
  firmware: Type.String(),
});
export type LitterboxDeviceVerdictDTO = Static<
  typeof LitterboxDeviceVerdictSchema
>;

export const LitterboxUseEventDataSchema = Type.Object({
  type: Type.Literal('litterbox_use'),
  elimination_type: LitterboxUseEliminationTypeSchema,
  /** What the visit left, in grams; absent when the box does not weigh waste. */
  elimination_weight: Type.Optional(Type.Number()),
  duration: Type.Number(),
  sample_rate_hz: Type.Optional(Type.Number()),
  straining: Type.Optional(Type.Boolean()),
  annotation: Type.Optional(LitterboxAnnotationSchema),
  segments: Type.Optional(
    Type.Union([Type.Array(LitterboxAnalysisStatePeriodSchema), Type.Null()]),
  ),
  device_verdict: Type.Optional(LitterboxDeviceVerdictSchema),
});
export type LitterboxUseEventDataDTO = Static<
  typeof LitterboxUseEventDataSchema
>;

export const FoodIntakeFoodTypeSchema = Type.Union([
  Type.Literal('dry'),
  Type.Literal('wet'),
  Type.Literal('treat'),
  Type.Literal('unknown'),
]);
export type FoodIntakeFoodTypeDTO = Static<typeof FoodIntakeFoodTypeSchema>;

export const FoodIntakeNutrientsSchema = Type.Record(
  Type.String(),
  Type.Number(),
);
export type FoodIntakeNutrientsDTO = Static<typeof FoodIntakeNutrientsSchema>;

export const FoodIntakeEventDataSchema = Type.Object({
  type: Type.Literal('food_intake'),
  food_type: FoodIntakeFoodTypeSchema,
  /** Grams eaten; absent when the feeder cannot weigh what was eaten. */
  amount: Type.Optional(Type.Number()),
  /** Seconds spent eating, the consumption signal of a feeder without a scale. */
  duration: Type.Optional(Type.Number()),
  food_id: Type.Optional(Type.Number()),
  nutrients: Type.Optional(FoodIntakeNutrientsSchema),
});
export type FoodIntakeEventDataDTO = Static<typeof FoodIntakeEventDataSchema>;

/**
 * Food put into a bowl, as opposed to food taken out of one.
 *
 * Named for the property that separates it from stocking a hopper: after this
 * event the food is in front of the animal. A machine dispensing on a schedule
 * and a person tipping in a scoop are the same event here — `caused_by` says
 * which, so the type never has to.
 *
 * `amount` is what went in, never the bowl's level. `level_before` and
 * `level_after` carry the level when the device weighs its bowl, which is what
 * makes "topped up onto leftovers" (`level_before > 0`) a reading rather than a
 * second event type. Both absent on feeders that cannot weigh.
 */
export const FoodServedEventDataSchema = Type.Object({
  type: Type.Literal('food_served'),
  food_type: FoodIntakeFoodTypeSchema,
  /** Grams added to the bowl by this serving. */
  amount: Type.Number(),
  food_id: Type.Optional(Type.Number()),
  /** Bowl level in grams immediately before the serving, when weighed. */
  level_before: Type.Optional(Type.Number()),
  /** Bowl level in grams immediately after the serving, when weighed. */
  level_after: Type.Optional(Type.Number()),
});
export type FoodServedEventDataDTO = Static<typeof FoodServedEventDataSchema>;

export const LitterboxMaintenanceEventTypeSchema = Type.Union([
  Type.Literal('scoop'),
  Type.Literal('deep_clean'),
  Type.Literal('litter_change'),
  Type.Literal('litter_addition'),
  /** The box or the whole monitor was picked up and set back. */
  Type.Literal('lifted'),
]);
export type LitterboxMaintenanceEventTypeDTO = Static<
  typeof LitterboxMaintenanceEventTypeSchema
>;

export const LitterboxMaintenanceEventDataSchema = Type.Object({
  type: Type.Literal('litterbox_maintenance'),
  maintenance_type: LitterboxMaintenanceEventTypeSchema,
  litter_amount: Type.Optional(Type.Number()),
});
export type LitterboxMaintenanceEventDataDTO = Static<
  typeof LitterboxMaintenanceEventDataSchema
>;

export const DeviceConnectivityStateSchema = Type.Union([
  Type.Literal('online'),
  Type.Literal('offline'),
  Type.Literal('error'),
]);
export type DeviceConnectivityStateDTO = Static<
  typeof DeviceConnectivityStateSchema
>;

export const DeviceConnectivityPreviousStateSchema = Type.Union([
  DeviceConnectivityStateSchema,
  Type.Literal('unknown'),
]);
export type DeviceConnectivityPreviousStateDTO = Static<
  typeof DeviceConnectivityPreviousStateSchema
>;

/**
 * Which side moved a device-status event (`isDeviceStatusEventType`): the
 * device itself, or its whole account. Unrelated to an event's `caused_by`.
 */
export const DeviceStatusCauseSchema = Type.Union([
  Type.Literal('device'),
  Type.Literal('account'),
]);
export type DeviceStatusCauseDTO = Static<typeof DeviceStatusCauseSchema>;

export const DeviceConnectivityEventDataSchema = Type.Object({
  type: Type.Literal('device_connectivity'),
  state: DeviceConnectivityStateSchema,
  previous_state: Type.Optional(DeviceConnectivityPreviousStateSchema),
  /** `account` when the device went with its account's connection. */
  cause: Type.Optional(DeviceStatusCauseSchema),
});
export type DeviceConnectivityEventDataDTO = Static<
  typeof DeviceConnectivityEventDataSchema
>;

/**
 * The user's own switch, as opposed to what the device reported: a disabled
 * device leaves the household from this moment and an enabled one rejoins it.
 */
export const DeviceEnablementEventDataSchema = Type.Object({
  type: Type.Literal('device_enablement'),
  enabled: Type.Boolean(),
  /** Which switch moved: the device's own, or its whole account's. */
  cause: Type.Optional(DeviceStatusCauseSchema),
});
export type DeviceEnablementEventDataDTO = Static<
  typeof DeviceEnablementEventDataSchema
>;

export const PetPresenceStateSchema = Type.Union([
  Type.Literal('away'),
  Type.Literal('home'),
  Type.Literal('outside'),
]);
export type PetPresenceStateDTO = Static<typeof PetPresenceStateSchema>;

export const PetPresenceContextSchema = Type.Union([
  Type.Literal('vet'),
  Type.Literal('travel'),
  Type.Literal('friend'),
  Type.Literal('manual'),
  /** Written only by the pet's close-profile / reopen-profile actions. */
  Type.Literal('profile_closed'),
  Type.Literal('profile_reopened'),
]);
export type PetPresenceContextDTO = Static<typeof PetPresenceContextSchema>;

export const PetPresencePreviousStateSchema = Type.Union([
  PetPresenceStateSchema,
  Type.Literal('unknown'),
]);
export type PetPresencePreviousStateDTO = Static<
  typeof PetPresencePreviousStateSchema
>;

export const PetPresenceEventDataSchema = Type.Object({
  type: Type.Literal('pet_presence'),
  state: PetPresenceStateSchema,
  context: Type.Optional(PetPresenceContextSchema),
  previous_state: Type.Optional(PetPresencePreviousStateSchema),
});
export type PetPresenceEventDataDTO = Static<typeof PetPresenceEventDataSchema>;

/**
 * The band a pet's daily food or water is judged against, from this moment
 * on. A full snapshot, plan included, so each past day resolves under the
 * setting and the plan it was set with.
 */
export const IntakeTargetEventDataSchema = Type.Union([
  Type.Object({
    type: Type.Literal('intake_target'),
    kind: Type.Literal('food'),
    measure: Type.Literal('amount'),
    tracked: Type.Boolean(),
    plan: EnergyPlanSchema,
    setting: FoodBandSettingSchema,
  }),
  Type.Object({
    type: Type.Literal('intake_target'),
    kind: Type.Literal('water'),
    measure: Type.Literal('amount'),
    tracked: Type.Boolean(),
    plan: WaterPlanSchema,
    setting: WaterBandSettingSchema,
  }),
]);
export type IntakeTargetEventDataDTO = Static<
  typeof IntakeTargetEventDataSchema
>;

/** Her ideal weight from this moment on, in grams; null clears it. */
export const WeightTargetEventDataSchema = Type.Object({
  type: Type.Literal('weight_target'),
  target_g: Type.Union([Type.Number({ exclusiveMinimum: 0 }), Type.Null()]),
});
export type WeightTargetEventDataDTO = Static<
  typeof WeightTargetEventDataSchema
>;

export const EventDataSchema = Type.Union([
  WeightMeasurementEventDataSchema,
  WaterIntakeEventDataSchema,
  LitterboxUseEventDataSchema,
  FoodIntakeEventDataSchema,
  FoodServedEventDataSchema,
  LitterboxMaintenanceEventDataSchema,
  DeviceConnectivityEventDataSchema,
  DeviceEnablementEventDataSchema,
  PetPresenceEventDataSchema,
  IntakeTargetEventDataSchema,
  WeightTargetEventDataSchema,
]);
export type EventDataDTO = Static<typeof EventDataSchema>;

/** `type` says which event the changes are for; every other field is optional. */
const changesTo = <Type extends TSchema, Fields extends TProperties>(
  schema: TObject<{ type: Type } & Fields>,
) =>
  Type.Intersect([
    Type.Object({ type: schema.properties.type }),
    Type.Partial(Type.Omit(schema, ['type'])),
  ]);

/**
 * The fields of an event's `data` that an edit changes. A field left out stays
 * as it is on the event, so an edit never writes back values it did not touch.
 * Another `type` turns the event into that type, and then has to be complete.
 */
export const EventDataChangesSchema = Type.Union([
  changesTo(WeightMeasurementEventDataSchema),
  changesTo(WaterIntakeEventDataSchema),
  changesTo(LitterboxUseEventDataSchema),
  Type.Intersect([
    Type.Object({
      type: Type.Literal('food_intake'),
      /** Null takes the food off the meal, and its nutrients with it. */
      food_id: Type.Optional(Type.Union([Type.Null(), Type.Number()])),
    }),
    Type.Partial(Type.Omit(FoodIntakeEventDataSchema, ['type', 'food_id'])),
  ]),
  changesTo(FoodServedEventDataSchema),
  changesTo(LitterboxMaintenanceEventDataSchema),
  changesTo(DeviceConnectivityEventDataSchema),
  changesTo(DeviceEnablementEventDataSchema),
  changesTo(PetPresenceEventDataSchema),
  IntakeTargetEventDataSchema,
  WeightTargetEventDataSchema,
]);
export type EventDataChangesDTO = Static<typeof EventDataChangesSchema>;

/** Every event type, read off the `type` of each `EventDataSchema` member. */
export const EventTypeSchema = Type.Index(EventDataSchema, ['type']);
export type EventType = Static<typeof EventTypeSchema>;

export type EventCategory = 'observation' | 'declaration';

/**
 * Whether an event of each type is something that happened at an instant, or
 * a declaration that changes what is in effect from then on. Lists and totals
 * of what happened leave declarations out.
 */
export const EVENT_CATEGORY: Record<EventType, EventCategory> = {
  weight_measurement: 'observation',
  water_intake: 'observation',
  litterbox_use: 'observation',
  food_intake: 'observation',
  food_served: 'observation',
  litterbox_maintenance: 'observation',
  device_connectivity: 'observation',
  device_enablement: 'observation',
  pet_presence: 'observation',
  intake_target: 'declaration',
  weight_target: 'declaration',
};

/** Every declaration type, read off `EVENT_CATEGORY`. */
export const DECLARATION_EVENT_TYPES: readonly EventType[] =
  EventTypeSchema.anyOf
    .map((literal) => literal.const)
    .filter((type) => EVENT_CATEGORY[type] === 'declaration');
