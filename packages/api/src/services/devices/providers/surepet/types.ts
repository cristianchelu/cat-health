/**
 * SurePetcare API response shapes. The schemas describe only the fields the
 * code reads and leave additional properties open, so a field the vendor adds
 * never fails a check; `SurePetClient` validates every body against them.
 * A field is required when its absence would make the resulting event wrong
 * rather than less detailed, so a renamed field skips the item instead of
 * misreading it.
 */

import {
  Type,
  type Static,
  type TSchema,
} from '@fastify/type-provider-typebox';
import type { EventCauseDTO } from 'shared';

/** Optional and nullable: the cloud sends absent and `null` interchangeably. */
export const Maybe = <S extends TSchema>(schema: S) =>
  Type.Optional(Type.Union([schema, Type.Null()]));

export const SurePetCloudPetSchema = Type.Object({
  id: Type.Number(),
  name: Maybe(Type.String()),
  household_id: Maybe(Type.Number()),
  tag_id: Maybe(Type.Number()),
  tag: Maybe(Type.Object({ id: Type.Number() })),
});
export type SurePetCloudPet = Static<typeof SurePetCloudPetSchema>;

export const SurePetDeviceTagSchema = Type.Object({
  id: Type.Number(),
  /** A flap's per-tag profile; feeders carry whatever the cloud defaults to. */
  profile: Maybe(Type.Number()),
});
export type SurePetDeviceTag = Static<typeof SurePetDeviceTagSchema>;

export const SurePetBowlStatusPayloadSchema = Type.Object({
  position: Maybe(Type.Number()),
  current_weight: Maybe(Type.Number()),
});
export type SurePetBowlStatusPayload = Static<
  typeof SurePetBowlStatusPayloadSchema
>;

export const SurePetDeviceStatusPayloadSchema = Type.Object({
  battery: Maybe(Type.Number()),
  signal: Maybe(Type.Object({ device_rssi: Maybe(Type.Number()) })),
  bowl_status: Maybe(Type.Array(SurePetBowlStatusPayloadSchema)),
  online: Maybe(Type.Boolean()),
});
export type SurePetDeviceStatusPayload = Static<
  typeof SurePetDeviceStatusPayloadSchema
>;

export const SurePetDeviceControlPayloadSchema = Type.Object({
  lid: Maybe(Type.Object({ close_delay: Maybe(Type.Number()) })),
  training_mode: Maybe(Type.Number()),
  bowls: Maybe(
    Type.Object({
      type: Maybe(Type.Number()),
      settings: Maybe(
        Type.Array(
          Type.Union([
            Type.Object({
              food_type: Maybe(Type.Number()),
              target: Maybe(Type.Number()),
            }),
            Type.Null(),
          ]),
        ),
      ),
    }),
  ),
});
export type SurePetDeviceControlPayload = Static<
  typeof SurePetDeviceControlPayloadSchema
>;

/** One device, as both the device list and the single-device route return it. */
export const SurePetCloudDeviceSchema = Type.Object({
  id: Type.Number(),
  product_id: Type.Number(),
  household_id: Maybe(Type.Number()),
  name: Maybe(Type.String()),
  serial_number: Maybe(Type.String()),
  parent_device_id: Maybe(Type.Number()),
  status: Type.Optional(SurePetDeviceStatusPayloadSchema),
  control: Type.Optional(SurePetDeviceControlPayloadSchema),
  /** The pet tags assigned to this device; `id` is a pet's `tag_id`. */
  tags: Maybe(Type.Array(Type.Union([SurePetDeviceTagSchema, Type.Null()]))),
});
export type SurePetCloudDevice = Static<typeof SurePetCloudDeviceSchema>;

/**
 * `me/start`, read only to find the household id. Its lists are part of the
 * envelope rather than items checked one by one.
 */
export const SurePetMeStartDataSchema = Type.Object({
  devices: Type.Optional(
    Type.Array(Type.Object({ household_id: Maybe(Type.Number()) })),
  ),
  pets: Type.Optional(
    Type.Array(Type.Object({ household_id: Maybe(Type.Number()) })),
  ),
  households: Type.Optional(Type.Array(Type.Object({ id: Type.Number() }))),
});
export type SurePetMeStartData = Static<typeof SurePetMeStartDataSchema>;

/**
 * A partial control document for `control/async`. Their app sends one
 * top-level key per request and always the whole sub-object under it.
 */
export type SurePetControlWrite = Pick<
  SurePetDeviceControlPayload,
  'lid' | 'bowls'
> & {
  /** `FeederTareType` on a feeder. */
  tare?: number;
};

/** One entry of a `device/{id}/tag/async` body. `TagRequestAction`. */
export interface SurePetTagWrite {
  tag_id: number;
  request_action: number;
}

/**
 * What `control/async` answered: the request it queued when the reply names
 * one, and the reply itself for when it does not.
 */
export interface SurePetControlReply {
  request: SurePetControlRequest | null;
  body: unknown;
}

/** One request as `control/async` returns it and `control/status` lists it. */
export const SurePetControlRequestSchema = Type.Object({
  request_id: Type.Optional(
    Type.Union([Type.String(), Type.Number(), Type.Null()]),
  ),
  /** `ControlRequestStatus`; their app reads either field. */
  status_id: Maybe(Type.Number()),
  status: Maybe(Type.Number()),
});
export type SurePetControlRequest = Static<typeof SurePetControlRequestSchema>;

export const SurePetTimelineWeightFrameSchema = Type.Object({
  /** Hardware bowl index. */
  index: Type.Number(),
  /** Grams the bowl gained (a serving) or lost (a meal). */
  change: Type.Number(),
  current_weight: Maybe(Type.Number()),
});
export type SurePetTimelineWeightFrame = Static<
  typeof SurePetTimelineWeightFrameSchema
>;

export const SurePetTimelineWeightRecordSchema = Type.Object({
  id: Type.Optional(Type.Number()),
  device_id: Type.Number(),
  tag_id: Maybe(Type.Number()),
  duration: Maybe(Type.Number()),
  /** Falls back to the entry's `created_at` when absent. */
  created_at: Maybe(Type.String()),
  /** `WeightContext` — why this record exists. Absent on older rows. */
  context: Maybe(Type.Number()),
  frames: Maybe(Type.Array(SurePetTimelineWeightFrameSchema)),
});
export type SurePetTimelineWeightRecord = Static<
  typeof SurePetTimelineWeightRecordSchema
>;

/**
 * The `data` column of a timeline entry, which arrives as a JSON *string*
 * rather than an object and so has to be parsed before anything can be read
 * off it. Carries the per-bowl food types and targets in hardware bowl order.
 */
export interface SurePetTimelineEntryData {
  weight?: {
    /** `FoodType` per bowl index. */
    food_type?: Array<number | null> | null;
    /** Target grams per bowl index. */
    target?: Array<number | null> | null;
    tare_value?: number | null;
  } | null;
  /** `FeederTareType` on a `FEEDER_RESET` entry. */
  tare_type?: number | null;
}

export const SurePetTimelinePetRefSchema = Type.Object({
  id: Type.Optional(Type.Number()),
  tag_id: Maybe(Type.Number()),
});
export type SurePetTimelinePetRef = Static<typeof SurePetTimelinePetRefSchema>;

export const SurePetConsumptionRecordSchema = Type.Object({
  id: Type.Optional(Type.Number()),
  tag_id: Maybe(Type.Number()),
  device_id: Maybe(Type.Number()),
  /** `SubstanceType`. */
  substance_type: Maybe(Type.Number()),
  change: Maybe(Type.Array(Type.Number())),
  at: Maybe(Type.String()),
});
export type SurePetConsumptionRecord = Static<
  typeof SurePetConsumptionRecordSchema
>;

/**
 * One bowl's entry in a report datapoint.
 *
 * `weight` is the bowl LEVEL after the visit and `change` is what the animal
 * took — the two are not interchangeable and only `change` is an amount. A
 * 3 g nibble from a full bowl reports `weight: 59, change: -3`.
 */
export const SurePetFeedingDatapointWeightSchema = Type.Object({
  index: Maybe(Type.Number()),
  /** Bowl level after the visit, in grams. NOT the amount consumed. */
  weight: Maybe(Type.Number()),
  /** Grams consumed, negative. This is the amount. */
  change: Type.Number(),
  food_type_id: Maybe(Type.Number()),
  target_weight: Maybe(Type.Number()),
});
export type SurePetFeedingDatapointWeight = Static<
  typeof SurePetFeedingDatapointWeightSchema
>;

export const SurePetFeedingDatapointSchema = Type.Object({
  from: Type.String(),
  to: Maybe(Type.String()),
  duration: Maybe(Type.Number()),
  /** `WeightContext`; report datapoints observed so far are all `PET_CLOSED`. */
  context: Maybe(Type.Number()),
  weights: Type.Array(SurePetFeedingDatapointWeightSchema),
  tag_id: Maybe(Type.Number()),
  device_id: Type.Number(),
  bowl_count: Maybe(Type.Number()),
  pet_id: Maybe(Type.Number()),
});
export type SurePetFeedingDatapoint = Static<
  typeof SurePetFeedingDatapointSchema
>;

/**
 * A timeline entry without its report datapoints, which are items of their
 * own: one that fails its check is dropped and the rest of the entry kept.
 */
export const SurePetTimelineEntryShellSchema = Type.Object({
  id: Type.Optional(Type.Number()),
  /** `TimelineEventType`; decides a weight record's role without `context`. */
  type: Type.Number(),
  created_at: Type.String(),
  /** JSON-encoded `SurePetTimelineEntryData`; parse, do not index. */
  data: Maybe(Type.String()),
  consumptions: Maybe(Type.Array(SurePetConsumptionRecordSchema)),
  weights: Maybe(Type.Array(SurePetTimelineWeightRecordSchema)),
  pets: Maybe(Type.Array(SurePetTimelinePetRefSchema)),
});
export type SurePetTimelineEntryShell = Static<
  typeof SurePetTimelineEntryShellSchema
>;

/** The report a timeline entry may carry. Not checked as one piece. */
export interface SurePetTimelineFeeding {
  datapoints?: SurePetFeedingDatapoint[] | null;
}

export type SurePetTimelineEntry = SurePetTimelineEntryShell & {
  feeding?: SurePetTimelineFeeding | null;
};

/**
 * A serving: food going INTO a bowl rather than out of it.
 *
 * Kept apart from `NormalizedFeedingDatapoint` because the two carry different
 * facts — a serving has no pet and no duration worth keeping, and it does have
 * the bowl levels either side.
 */
export interface NormalizedServedDatapoint {
  from: Date;
  /** Grams added. Always positive. */
  amount_g: number;
  /** SurePet cloud device id */
  device_id?: number;
  /** SurePet hardware bowl index (0 | 1); not a compartment id. */
  bowl_index: number;
  /**
   * Bowl level in grams before and after this serving. Both absent together
   * when the frame carried no `current_weight` — a level we did not read is
   * not a level of zero, and inventing one would turn every unweighed serving
   * into a "fresh bowl".
   */
  level_before_g?: number;
  level_after_g?: number;
  /** `FoodType` for this bowl, read off the entry's own payload. */
  food_type_id?: number;
  timeline_entry_id?: number;
  source_id: string;
}

/** Normalized feeding event used internally before mapping to local events. */
export interface NormalizedFeedingDatapoint {
  from: Date;
  to?: Date;
  duration_s?: number;
  amount_g: number;
  tag_id?: number;
  /** SurePet cloud device id */
  device_id?: number;
  /** SurePet cloud pet id */
  pet_id?: number;
  timeline_entry_id?: number;
  source_id: string;
  /** SurePet hardware bowl index when consumption is per-bowl. */
  bowl_index?: number;
  /**
   * Who ate it, as far as the feeder is willing to say. `pet` is a chip read;
   * `other_animal` is the feeder reporting an intruder it did not recognise;
   * `unknown` is a reading it distrusts. Absent means the source predates
   * `context` and is assumed to be a recognised pet, as it always was.
   */
  cause?: EventCauseDTO;
  /** The record's raw `WeightContext`, when it had one. */
  weight_context?: number;
}
