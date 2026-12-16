import {
  type Static,
  type TSchema,
  Type,
} from '@fastify/type-provider-typebox';
import {
  ENERGY_MODEL_IDS,
  FOOD_PRESETS,
  WATER_MODEL_IDS,
  WATER_PRESETS,
  literalUnion,
  parseWithSchema,
} from 'shared';

/**
 * Persistence-owned contract for the event `data` and `provider_data` JSON
 * columns, and the owner of the domain types in `domain/events.ts`, which are
 * their `Static`.
 *
 * Deliberately declared here rather than reusing the wire schemas in `shared`:
 * stored rows are a historical archive that only changes via migration, while
 * the DTOs track the current API. `routes/mappers/events.ts` is the seam
 * between the two.
 */

/** SurePet's description of a meal its feeder weighed. */
const StoredSurePetMealProviderDataSchema = Type.Object({
  provider: Type.Literal('surepet'),
  tag_id: Type.Optional(Type.Number()),
  /** SurePet cloud device id */
  device_id: Type.Optional(Type.Number()),
  /** SurePet cloud pet id */
  pet_id: Type.Optional(Type.Number()),
  duration_s: Type.Optional(Type.Number()),
  timeline_entry_id: Type.Optional(Type.Number()),
  /** SurePet hardware bowl index (0 | 1); not a compartment id. */
  bowl_index: Type.Optional(Type.Number()),
  /**
   * The weight record's `WeightContext`. Kept so a later pass can tell a chip
   * read (`PET_CLOSED`) from an intruder or a dubious reading that happens to
   * carry a tag id — only the first may ever be resolved to a pet.
   */
  weight_context: Type.Optional(Type.Number()),
});

/** SurePet's description of food a person put in its feeder's bowl. */
const StoredSurePetServingProviderDataSchema = Type.Object({
  provider: Type.Literal('surepet'),
  /** SurePet cloud device id */
  device_id: Type.Optional(Type.Number()),
  timeline_entry_id: Type.Optional(Type.Number()),
  /** SurePet hardware bowl index (0 | 1); not a compartment id. */
  bowl_index: Type.Optional(Type.Number()),
});

/** PetLibro's description of a release from its feeder's hopper. */
const StoredPetLibroServingProviderDataSchema = Type.Object({
  provider: Type.Literal('petlibro'),
  /** The feeder's own count, in PetLibro portions, before conversion to grams. */
  portions: Type.Number(),
  /**
   * Where the grams per portion came from: the user weighing one, the ratio
   * the device reports, or the app's nominal portion, which is an estimate.
   */
  grams_per_portion_source: Type.Optional(
    Type.Union([
      Type.Literal('weighed'),
      Type.Literal('device'),
      Type.Literal('nominal'),
    ]),
  ),
});

/** PetKit's description of a litter box visit. */
const StoredPetKitLitterVisitProviderDataSchema = Type.Object({
  provider: Type.Literal('petkit'),
  /** Which cloud list the visit came from: a visit record or the pet-out graph. */
  record: Type.Union([Type.Literal('visit'), Type.Literal('graph')]),
  cloud_event_id: Type.Optional(Type.String()),
  cloud_pet_id: Type.Optional(Type.String()),
  cloud_pet_name: Type.Optional(Type.String()),
});

/** PetKit's description of a meal its feeder saw. */
const StoredPetKitMealProviderDataSchema = Type.Object({
  provider: Type.Literal('petkit'),
  cloud_event_id: Type.Optional(Type.String()),
  cloud_pet_id: Type.Optional(Type.String()),
});

/** PetKit's description of food its feeder released into the bowl. */
const StoredPetKitServingProviderDataSchema = Type.Object({
  provider: Type.Literal('petkit'),
  cloud_event_id: Type.Optional(Type.String()),
});

/**
 * The event `provider_data` column, keyed by the event's `type`: each entry is
 * the union, discriminated by `provider`, of how a source describes that kind
 * of event. Its identity is the `external_id` column, so no shape carries a key.
 */
export const StoredEventProviderDataSchemas = {
  litterbox_use: Type.Union([StoredPetKitLitterVisitProviderDataSchema]),
  food_intake: Type.Union([
    StoredSurePetMealProviderDataSchema,
    StoredPetKitMealProviderDataSchema,
  ]),
  food_served: Type.Union([
    StoredSurePetServingProviderDataSchema,
    StoredPetLibroServingProviderDataSchema,
    StoredPetKitServingProviderDataSchema,
  ]),
} satisfies Partial<
  Record<Static<typeof StoredEventDataSchema>['type'], TSchema>
>;

export type ProviderDescribedEventType =
  keyof typeof StoredEventProviderDataSchemas;

export const StoredWeightMeasurementSchema = Type.Object({
  type: Type.Literal('weight_measurement'),
  weight: Type.Number(),
});

export const StoredWaterIntakeSchema = Type.Object({
  type: Type.Literal('water_intake'),
  amount: Type.Number(),
  duration: Type.Optional(Type.Number()),
  source: Type.Optional(
    Type.Union([Type.Literal('drinking'), Type.Literal('food')]),
  ),
  /** Total weight drop before rate filtering, in ml. */
  raw_amount: Type.Optional(Type.Number()),
  /** Amount the rate filter removed as spill or play, in ml. */
  excluded_amount: Type.Optional(Type.Number()),
  /** True when any segments were excluded. */
  filtered: Type.Optional(Type.Boolean()),
});

export const StoredLitterboxBoutAnnotationSchema = Type.Object({
  bout_index: Type.Number(),
  t_start_s: Type.Number(),
  t_end_s: Type.Number(),
  bout_type: Type.Union([
    Type.Literal('urination'),
    Type.Literal('defecation'),
    Type.Literal('unknown'),
  ]),
});

export const StoredLitterboxAnnotationSchema = Type.Object({
  bouts: Type.Array(StoredLitterboxBoutAnnotationSchema),
  /** When true, omit from human-verified export / training fixtures (bad data). */
  excluded: Type.Optional(Type.Boolean()),
});

const StoredLitterboxAnalysisStatePeriodSchema = Type.Object({
  state: Type.String(),
  start: Type.Number(),
  end: Type.Number(),
  elimination_type: Type.Optional(
    Type.Union([Type.Literal('urination'), Type.Literal('defecation')]),
  ),
});

export const StoredEliminationTypeSchema = Type.Union([
  Type.Literal('urination'),
  Type.Literal('defecation'),
  Type.Literal('both'),
  Type.Literal('no_elimination'),
  Type.Literal('unknown'),
]);

export const StoredLitterboxUseSchema = Type.Object({
  type: Type.Literal('litterbox_use'),
  elimination_type: StoredEliminationTypeSchema,
  /** Absent when the box does not weigh what a visit leaves. */
  elimination_weight: Type.Optional(Type.Number()),
  duration: Type.Number(),
  /**
   * True samples-per-second of this visit's raw_data weight trace; converts
   * `segments` sample indices to seconds. Derived from v2 per-sample offsets
   * (or count/duration for v1); absent on rows predating the backfill.
   */
  sample_rate_hz: Type.Optional(Type.Number()),
  straining: Type.Optional(Type.Boolean()),
  annotation: Type.Optional(StoredLitterboxAnnotationSchema),
  /**
   * Full server `StateAnalyzer` period list (sample indices). `null` = not analyzed / cleared;
   * `[]` = analyzed, zero periods. Per-row `elimination_type` (urination/defecation) is set on ingest/analyze.
   */
  segments: Type.Optional(
    Type.Union([
      Type.Array(StoredLitterboxAnalysisStatePeriodSchema),
      Type.Null(),
    ]),
  ),
  device_verdict: Type.Optional(
    Type.Object({
      visit_id: Type.Number(),
      elimination_type: StoredEliminationTypeSchema,
      cat_index: Type.Number(),
      cat_weight: Type.Number(),
      waste_weight: Type.Number(),
      segments: Type.Array(StoredLitterboxAnalysisStatePeriodSchema),
      firmware: Type.String(),
    }),
  ),
});

const StoredFoodTypeSchema = Type.Union([
  Type.Literal('dry'),
  Type.Literal('wet'),
  Type.Literal('treat'),
  Type.Literal('unknown'),
]);

export const StoredFoodIntakeSchema = Type.Object({
  type: Type.Literal('food_intake'),
  food_type: StoredFoodTypeSchema,
  /** Grams eaten; absent when the feeder cannot weigh what was eaten. */
  amount: Type.Optional(Type.Number()),
  /** Seconds spent eating, the consumption signal of a feeder without a scale. */
  duration: Type.Optional(Type.Number()),
  food_id: Type.Optional(Type.Number()),
  /**
   * Computed nutrient totals for the intake, keyed by nutrient. Known keys:
   * `calories`, `moisture_ml`, `protein_g`, `fat_g`, `fiber_g`, `ash_g`,
   * `carbs_g`, `calcium_mg`, `phosphorus_mg`, `taurine_mg`, `sodium_mg`,
   * `omega3_g`, `omega6_g`.
   */
  nutrients: Type.Optional(Type.Record(Type.String(), Type.Number())),
});

export const StoredFoodServedSchema = Type.Object({
  type: Type.Literal('food_served'),
  food_type: StoredFoodTypeSchema,
  /** Grams added to the bowl by this serving. */
  amount: Type.Number(),
  food_id: Type.Optional(Type.Number()),
  /** Bowl level in grams immediately before the serving, when weighed. */
  level_before: Type.Optional(Type.Number()),
  /** Bowl level in grams immediately after the serving, when weighed. */
  level_after: Type.Optional(Type.Number()),
});

export const StoredLitterboxMaintenanceSchema = Type.Object({
  type: Type.Literal('litterbox_maintenance'),
  maintenance_type: Type.Union([
    Type.Literal('scoop'),
    Type.Literal('deep_clean'),
    Type.Literal('litter_change'),
    Type.Literal('litter_addition'),
    Type.Literal('lifted'),
  ]),
  /** In grams, for `litter_change` and `litter_addition`. */
  litter_amount: Type.Optional(Type.Number()),
});

export const StoredDeviceConnectivityStateSchema = Type.Union([
  Type.Literal('online'),
  Type.Literal('offline'),
  Type.Literal('error'),
]);

export const StoredDeviceConnectivityPreviousStateSchema = Type.Union([
  StoredDeviceConnectivityStateSchema,
  Type.Literal('unknown'),
]);

export const StoredDeviceStatusCauseSchema = Type.Union([
  Type.Literal('device'),
  Type.Literal('account'),
]);

export const StoredDeviceConnectivitySchema = Type.Object({
  type: Type.Literal('device_connectivity'),
  state: StoredDeviceConnectivityStateSchema,
  previous_state: Type.Optional(StoredDeviceConnectivityPreviousStateSchema),
  /** `account` when the device went with its account's connection. */
  cause: Type.Optional(StoredDeviceStatusCauseSchema),
});

export const StoredDeviceEnablementSchema = Type.Object({
  type: Type.Literal('device_enablement'),
  enabled: Type.Boolean(),
  /** Which switch moved: the device's own, or its whole account's. */
  cause: Type.Optional(StoredDeviceStatusCauseSchema),
});

export const StoredPetPresenceStateSchema = Type.Union([
  Type.Literal('away'),
  Type.Literal('home'),
  Type.Literal('outside'),
]);

export const StoredPetPresenceContextSchema = Type.Union([
  Type.Literal('vet'),
  Type.Literal('travel'),
  Type.Literal('friend'),
  Type.Literal('manual'),
  Type.Literal('profile_closed'),
  Type.Literal('profile_reopened'),
]);

export const StoredPetPresencePreviousStateSchema = Type.Union([
  StoredPetPresenceStateSchema,
  Type.Literal('unknown'),
]);

export const StoredPetPresenceSchema = Type.Object({
  type: Type.Literal('pet_presence'),
  state: StoredPetPresenceStateSchema,
  context: Type.Optional(StoredPetPresenceContextSchema),
  previous_state: Type.Optional(StoredPetPresencePreviousStateSchema),
});

const StoredCustomBandSettingSchema = Type.Object({
  target: Type.Number(),
  tolerance: Type.Number(),
  source_event_id: Type.Optional(Type.Integer()),
});

/** Model and preset ids are append-only in `shared`, so every id a row can hold is still in these lists. */
export const StoredFoodIntakeTargetSchema = Type.Object({
  type: Type.Literal('intake_target'),
  kind: Type.Literal('food'),
  measure: Type.Literal('amount'),
  tracked: Type.Boolean(),
  plan: Type.Array(literalUnion(ENERGY_MODEL_IDS)),
  setting: Type.Union([
    Type.Object({ preset: literalUnion(FOOD_PRESETS) }),
    StoredCustomBandSettingSchema,
  ]),
});

export const StoredWaterIntakeTargetSchema = Type.Object({
  type: Type.Literal('intake_target'),
  kind: Type.Literal('water'),
  measure: Type.Literal('amount'),
  tracked: Type.Boolean(),
  plan: Type.Array(literalUnion(WATER_MODEL_IDS)),
  setting: Type.Union([
    Type.Object({ preset: literalUnion(WATER_PRESETS) }),
    StoredCustomBandSettingSchema,
  ]),
});

export const StoredWeightTargetSchema = Type.Object({
  type: Type.Literal('weight_target'),
  target_g: Type.Union([Type.Number(), Type.Null()]),
});

export const StoredEventDataSchema = Type.Union([
  StoredWeightMeasurementSchema,
  StoredWaterIntakeSchema,
  StoredLitterboxUseSchema,
  StoredFoodIntakeSchema,
  StoredFoodServedSchema,
  StoredLitterboxMaintenanceSchema,
  StoredDeviceConnectivitySchema,
  StoredDeviceEnablementSchema,
  StoredPetPresenceSchema,
  StoredFoodIntakeTargetSchema,
  StoredWaterIntakeTargetSchema,
  StoredWeightTargetSchema,
]);

/**
 * Corruption canary for the event `data` JSON blob: rejects out-of-band
 * garbage; does not coerce or normalize legitimate shape drift.
 */
export function parseStoredEventData(
  value: unknown,
): Static<typeof StoredEventDataSchema> | null {
  return parseWithSchema(StoredEventDataSchema, value) ?? null;
}

/**
 * Corruption canary for the event `provider_data` JSON column, checked against
 * the shapes its row's `type` allows.
 */
export function parseStoredEventProviderData<
  T extends ProviderDescribedEventType,
>(
  type: T,
  value: unknown,
): Static<(typeof StoredEventProviderDataSchemas)[T]> | null {
  return parseWithSchema(StoredEventProviderDataSchemas[type], value) ?? null;
}
