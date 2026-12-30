import { Type, type Static } from '@fastify/type-provider-typebox';
import { TimestampPrecisionSchema } from '../../eventTime.ts';
import { getPaginatedResponseSchema } from './common.ts';
import { literalUnion } from '../runtimeSchema.ts';
import { ATTACHMENTS_PER_EVENT, NewAttachmentSchema } from './media.ts';
import {
  EventDataChangesSchema,
  EventDataSchema,
  EventTypeSchema,
  LitterboxUseEliminationTypeSchema,
  type LitterboxAnalysisStatePeriodDTO,
  type LitterboxDeviceVerdictDTO,
} from './eventData.ts';

/**
 * Legacy fallback rate (Hz) only — real hardware pushes ~7.3Hz. Prefer the
 * visit's persisted `data.sample_rate_hz`, or `deriveLitterboxSampleRateHz`
 * over decoded raw_data; reach for this constant only when both are absent.
 */
export const LITTERBOX_SAMPLE_HZ = 10;

/** Longest note the API accepts. A paragraph about one visit, not a journal. */
export const EVENT_NOTE_MAX_LENGTH = 2000;

/**
 * One row from server `StateAnalyzer` periods, persisted on the event as `data.segments`.
 * Sample indices `start` / `end` align with the weight array; convert to seconds with the
 * visit's `data.sample_rate_hz` (falling back to `LITTERBOX_SAMPLE_HZ`).
 * Per-interval stats (variance, mean) are not persisted — UIs that need them recompute from `raw_data` weights.
 */
export type LitterboxAnalysisStatePeriod = LitterboxAnalysisStatePeriodDTO;

export type LitterboxDeviceVerdict = LitterboxDeviceVerdictDTO;

/**
 * What caused the event.
 *
 * `unknown` is the unresolved state — it wants a human, and it is what the
 * review queue selects on. Every other value is a decision someone or something
 * already made. `pet` says an animal of ours did it; `pet_id` then names which,
 * or stays null when we know it was a pet but not which one.
 *
 * The remaining values say the event happened without a pet, by naming what did
 * it rather than what it wasn't — the robot vacuum knocking the fountain, a
 * person refilling a bowl. Only `pet` may carry a `pet_id`; a DB CHECK enforces
 * that and nothing else, so this list can grow without a migration.
 *
 * `device` is an appliance acting on its own: a feeder dispensing on its
 * schedule, an automation firing. A person acting through the machine, pressing
 * its button or "feed now" in an app, is `human`; when nobody can say which, it
 * stays `unknown`.
 */
export const EventCauseSchema = Type.Union([
  Type.Literal('unknown'),
  Type.Literal('pet'),
  Type.Literal('robot_vacuum'),
  Type.Literal('human'),
  Type.Literal('device'),
  Type.Literal('other_animal'),
  Type.Literal('environment'),
]);
export type EventCauseDTO = Static<typeof EventCauseSchema>;

/** Causes that mean no pet of ours was involved — everything but `pet`/`unknown`. */
export const NON_PET_CAUSES = [
  'robot_vacuum',
  'human',
  'device',
  'other_animal',
  'environment',
] as const satisfies readonly EventCauseDTO[];

/**
 * How the cause was established, in rough order of trust: an RFID chip is not a
 * guess, a weight plateau is. Null when nothing has decided yet.
 *
 * Which sources count as knowing the pet is `isPetPositivelyIdentified`'s call.
 */
export const EventAttributionSourceSchema = Type.Union([
  Type.Literal('microchip'),
  Type.Literal('recognizer'),
  Type.Literal('weight'),
  Type.Literal('manual'),
]);
export type EventAttributionSourceDTO = Static<
  typeof EventAttributionSourceSchema
>;

/**
 * What a person can still have to settle about an event. The API decides which
 * apply, and each one goes away on its own answer.
 */
export const ATTENTION_REASONS = [
  /** No pet was found. */
  'pet_unknown',
  /** The pet is a guess nobody confirmed. */
  'pet_unconfirmed',
] as const;
export const AttentionReasonSchema = literalUnion(ATTENTION_REASONS);
export type AttentionReasonDTO = Static<typeof AttentionReasonSchema>;

const GetEventFieldsSchema = Type.Object({
  id: Type.Number(),
  parent_event_id: Type.Union([Type.Number(), Type.Null()]),
  pet_id: Type.Union([Type.Number(), Type.Null()]),
  caused_by: EventCauseSchema,
  attributed_by: Type.Union([EventAttributionSourceSchema, Type.Null()]),
  device_id: Type.Union([Type.Null(), Type.Number()]),
  timestamp: Type.String({ format: 'date-time' }),
  /** How exact `timestamp` is; null means exact. See `roughTimestamp` for where a rough one sits. */
  timestamp_precision: Type.Union([TimestampPrecisionSchema, Type.Null()]),
  /** When the row was written; null on rows older than the column. */
  recorded_at: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
  data: EventDataSchema,
  raw_data: Type.Union([Type.Null(), Type.Array(Type.Number())]),
  /** A person checked the whole event or entered it; see `eventCheckState`. */
  human_reviewed: Type.Boolean(),
  /** What a person still has to settle; empty when nothing. */
  attention: Type.Array(AttentionReasonSchema),
  /**
   * The owner's free-text note, or null. The one field on an event surface
   * that is neither measured nor guessed, so it is edited in place rather
   * than through the correction form.
   */
  note: Type.Union([Type.String(), Type.Null()]),
  /** When `note` was last written; null whenever `note` is. */
  note_updated_at: Type.Union([
    Type.String({ format: 'date-time' }),
    Type.Null(),
  ]),
  /** A deleted event is in no list but the one that asks for them, and takes no edits. */
  deleted: Type.Boolean(),
});

export const GetEventSchema = GetEventFieldsSchema;
export type GetEventDTO = Static<typeof GetEventSchema>;

/**
 * List row on GET /events — everything but `raw_data`. Sensor blobs (litterbox
 * v2 is ~6 bytes/sample, serialized as a JSON number[]) would dominate list
 * payloads; views that decode the signal fetch the single event by id instead.
 */
export const GetEventListItemSchema = Type.Omit(GetEventFieldsSchema, [
  'raw_data',
]);
export type GetEventListItemDTO = Static<typeof GetEventListItemSchema>;

/** Child row on GET /events/:id — same shape as parent, no nested children. */
export const GetEventChildSchema = GetEventFieldsSchema;
export type GetEventChildDTO = Static<typeof GetEventChildSchema>;

export const GetEventWithChildrenSchema = Type.Intersect([
  GetEventSchema,
  Type.Object({
    children: Type.Array(GetEventChildSchema),
  }),
]);
export type GetEventWithChildrenDTO = Static<typeof GetEventWithChildrenSchema>;

export const GetEventsSchema = Type.Array(GetEventListItemSchema);
export type GetEventsDTO = Static<typeof GetEventsSchema>;

export const PostEventRequestSchema = Type.Intersect([
  Type.Omit(GetEventSchema, [
    'id',
    'timestamp',
    'timestamp_precision',
    'recorded_at',
    'raw_data',
    'caused_by',
    'attributed_by',
    'attention',
    'note',
    'note_updated_at',
    'deleted',
  ]),
  Type.Object({
    timestamp: Type.Optional(Type.String({ format: 'date-time' })),
    /** Only what `EVENT_TIMESTAMP_PRECISIONS` allows for the type. */
    timestamp_precision: Type.Optional(
      Type.Union([TimestampPrecisionSchema, Type.Null()]),
    ),
    /** Omit to let `pet_id` speak: a pet if present, otherwise unresolved. */
    caused_by: Type.Optional(EventCauseSchema),
    /** Held uploads to attach, committed with the event. */
    attachments: Type.Optional(
      Type.Array(NewAttachmentSchema, { maxItems: ATTACHMENTS_PER_EVENT }),
    ),
    /** `note_updated_at` is never accepted from a client — the server stamps it. */
    note: Type.Optional(
      Type.Union([
        Type.String({ maxLength: EVENT_NOTE_MAX_LENGTH }),
        Type.Null(),
      ]),
    ),
  }),
]);
export type PostEventRequestDTO = Static<typeof PostEventRequestSchema>;

export const PatchEventParamsSchema = Type.Object({ eventId: Type.Number() });
export type PatchEventParamsDTO = Static<typeof PatchEventParamsSchema>;

/** What a person may enter as a visit's cat weight. */
export const CAT_WEIGHT_RANGE_G = { min: 500, max: 20_000 };

export const PatchEventRequestSchema = Type.Object({
  pet_id: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  /** A non-pet cause clears `pet_id`; a `pet_id` in the same body implies `pet`. */
  caused_by: Type.Optional(EventCauseSchema),
  data: Type.Optional(EventDataChangesSchema),
  /** Only on an event whose time `isStatedTime`; either may be sent alone. */
  timestamp: Type.Optional(Type.String({ format: 'date-time' })),
  timestamp_precision: Type.Optional(
    Type.Union([TimestampPrecisionSchema, Type.Null()]),
  ),
  human_reviewed: Type.Optional(Type.Boolean()),
  /** A visit's cat weight in grams, or null to remove a false one. Only on a visit. */
  cat_weight_g: Type.Optional(
    Type.Union([
      Type.Number({
        minimum: CAT_WEIGHT_RANGE_G.min,
        maximum: CAT_WEIGHT_RANGE_G.max,
      }),
      Type.Null(),
    ]),
  ),
  /**
   * Write or clear the note. An empty string clears it, same as `null` — the
   * UI's "delete everything you typed and save" is the same intent as the
   * clear action, and one stored representation keeps `note_updated_at`
   * honest.
   */
  note: Type.Optional(
    Type.Union([
      Type.String({ maxLength: EVENT_NOTE_MAX_LENGTH }),
      Type.Null(),
    ]),
  ),
});
export type PatchEventRequestDTO = Static<typeof PatchEventRequestSchema>;

/** The save a request made, for an undo to take back; null when it changed nothing. */
const SaveIdSchema = Type.Union([Type.Integer(), Type.Null()]);

export const PatchEventResponseSchema = Type.Object({
  ...GetEventSchema.properties,
  save_id: SaveIdSchema,
});
export type PatchEventResponseDTO = Static<typeof PatchEventResponseSchema>;

/** Which events, whether a page of them is wanted or only the first. */
const eventFilters = {
  pet_id: Type.Optional(Type.Number()),
  caused_by: Type.Optional(EventCauseSchema),
  attributed_by: Type.Optional(EventAttributionSourceSchema),
  device_id: Type.Optional(Type.Number()),
  startTime: Type.Optional(Type.String({ format: 'date-time' })), // ISO 8601 format
  endTime: Type.Optional(Type.String({ format: 'date-time' })),
  includeChildren: Type.Optional(Type.Boolean()),
  human_reviewed: Type.Optional(Type.Boolean()),
  /** Whether the pet is known: positively identified or reviewed by a person. */
  pet_confirmed: Type.Optional(Type.Boolean()),
  /** Whether an attention reason applies. With `pet_id`, unnamed events count as that pet's. */
  needs_attention: Type.Optional(Type.Boolean()),
  /** Filters on `data.type` — e.g. `food_intake` for the log flow's recents. */
  eventType: Type.Optional(EventTypeSchema),
  /** The deleted events in place of the others. */
  deleted: Type.Optional(Type.Boolean()),
};

export const GetEventsQuerySchema = Type.Object({
  ...eventFilters,
  limit: Type.Optional(Type.Number({ minimum: 1, maximum: 5000 })),
  offset: Type.Optional(Type.Number({ minimum: 0 })),
});
export type GetEventsQueryDTO = Static<typeof GetEventsQuerySchema>;

export const GetFirstEventQuerySchema = Type.Object({
  ...eventFilters,
  /** `asc` finds the oldest match, `desc` the newest. */
  order: literalUnion(['asc', 'desc']),
});
export type GetFirstEventQueryDTO = Static<typeof GetFirstEventQuerySchema>;

export const GetFirstEventResponseSchema = Type.Object({
  /** Null when nothing matches. */
  timestamp: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
});
export type GetFirstEventResponseDTO = Static<
  typeof GetFirstEventResponseSchema
>;

export const GetEventsResponseSchema =
  getPaginatedResponseSchema(GetEventsSchema);
export type GetEventsResponseDTO = Static<typeof GetEventsResponseSchema>;

export const DeleteEventParamsSchema = Type.Object({ eventId: Type.Number() });
export type DeleteEventParamsDTO = Static<typeof DeleteEventParamsSchema>;

export const DeleteEventResponseSchema = Type.Object({
  success: Type.Boolean(),
  save_id: SaveIdSchema,
});
export type DeleteEventResponseDTO = Static<typeof DeleteEventResponseSchema>;

export const EventHistoryParamsSchema = Type.Object({
  eventId: Type.Integer(),
});

/** What a line of history says of an event; a field it says nothing of is absent. */
export const EventHistoryFactsSchema = Type.Object({
  /** Only when a save made it another kind of event. */
  kind: Type.Optional(EventTypeSchema),
  /** Several pets when the source could not choose between them, none when it named none. */
  who: Type.Optional(
    Type.Object({
      pet_ids: Type.Array(Type.Integer()),
      caused_by: EventCauseSchema,
    }),
  ),
  elimination_type: Type.Optional(LitterboxUseEliminationTypeSchema),
  waste_g: Type.Optional(Type.Number()),
  food_g: Type.Optional(Type.Number()),
  water_ml: Type.Optional(Type.Number()),
  /** Null when the meal's food was taken off it. */
  food_id: Type.Optional(Type.Union([Type.Integer(), Type.Null()])),
  /** Null when the reading was removed. */
  cat_weight_g: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  straining: Type.Optional(Type.Boolean()),
  time: Type.Optional(
    Type.Object({
      timestamp: Type.String({ format: 'date-time' }),
      precision: Type.Union([TimestampPrecisionSchema, Type.Null()]),
    }),
  ),
  /** Whether the note was written or removed. */
  note: Type.Optional(Type.Boolean()),
  /** Only when the save did nothing else. */
  reviewed: Type.Optional(Type.Boolean()),
});
export type EventHistoryFactsDTO = Static<typeof EventHistoryFactsSchema>;

const EventHistoryFactSchema = Type.KeyOf(EventHistoryFactsSchema);
export type EventHistoryFact = Static<typeof EventHistoryFactSchema>;
export const EVENT_HISTORY_FACTS: readonly EventHistoryFact[] =
  EventHistoryFactSchema.anyOf.map((fact) => fact.const);

/** Why a lookup has no answer, where the reason has a name; others are free text. */
export const LOOKUP_FAILURE = {
  timeout: 'timeout',
  missingPhoto: 'missing photo',
} as const;

const EventHistoryLineSchema = Type.Object({
  /** Null on the event as it came, when nothing has changed it. */
  id: Type.Union([Type.Integer(), Type.Null()]),
  /** `first` is the event as it came, `failed` a lookup without an answer. */
  action: literalUnion(['first', 'answer', 'failed', 'edit', 'delete']),
  source: literalUnion(['device', 'server', 'recognizer', 'camera', 'person']),
  /** The device that spoke. */
  device_id: Type.Union([Type.Integer(), Type.Null()]),
  /** The model that looked at the photo. */
  model: Type.Union([Type.String(), Type.Null()]),
  /** Null on what a person had changed before changes were kept. */
  created_at: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
  said: EventHistoryFactsSchema,
  /** What a save replaced, for the facts in `said` that had another value. */
  was: EventHistoryFactsSchema,
  /** The facts of an answer that did not become the event's. */
  unused: Type.Array(EventHistoryFactSchema),
  /** Why a `failed` line has no answer; see `LOOKUP_FAILURE`. */
  reason: Type.Union([Type.String(), Type.Null()]),
  /** Whether a save is taken back at this moment. */
  undone: Type.Boolean(),
});
export type EventHistoryLineDTO = Static<typeof EventHistoryLineSchema>;

/** What was said and done about an event, oldest first. */
export const GetEventHistoryResponseSchema = Type.Object({
  lines: Type.Array(EventHistoryLineSchema),
  /** The save an undo takes back next. */
  undo_id: Type.Union([Type.Integer(), Type.Null()]),
  /** The save a redo puts back next. */
  redo_id: Type.Union([Type.Integer(), Type.Null()]),
});
export type GetEventHistoryResponseDTO = Static<
  typeof GetEventHistoryResponseSchema
>;

/** Names the save the person saw, so a second click is not a second undo. */
export const PostEventUndoBodySchema = Type.Object({
  target_id: Type.Integer(),
});
export type PostEventUndoBodyDTO = Static<typeof PostEventUndoBodySchema>;

export const PostEventUndoResponseSchema = Type.Object({
  /** Null when the event is deleted now. */
  event: Type.Union([GetEventSchema, Type.Null()]),
});
export type PostEventUndoResponseDTO = Static<
  typeof PostEventUndoResponseSchema
>;

/**
 * The most days one trend may span. Every series is built a day at a time, so
 * the cap keeps one GET from allocating centuries of buckets.
 */
export const TREND_WINDOW_MAX_DAYS = 3660;

const TrendWindowDaysSchema = Type.Optional(
  Type.Number({ minimum: 1, maximum: TREND_WINDOW_MAX_DAYS }),
);

// Weight trends
export const WeightTrendParamsSchema = Type.Object({ petId: Type.Number() });
export type WeightTrendParamsDTO = Static<typeof WeightTrendParamsSchema>;

export const WeightTrendQuerySchema = Type.Object({
  days: TrendWindowDaysSchema,
  timezone: Type.Optional(Type.String()),
});
export type WeightTrendQueryDTO = Static<typeof WeightTrendQuerySchema>;

export const UntrackedIntervalSchema = Type.Object({
  start: Type.String({ format: 'date-time' }),
  end: Type.String({ format: 'date-time' }),
});
export type UntrackedIntervalDTO = Static<typeof UntrackedIntervalSchema>;

export const WeightTrendPointSchema = Type.Object({
  date: Type.String(),
  weight: Type.Number(),
  timestamp: Type.String(),
  tracked: Type.Boolean(),
});
export type WeightTrendPointDTO = Static<typeof WeightTrendPointSchema>;

/** A sudden loss or gain her latest weigh-in shows; the API's `suddenWeightChange` has the rule. */
export const SuddenWeightChangeSchema = Type.Object({
  /** The event the weigh-in is read and corrected on: its litterbox visit, or the weigh-in itself. */
  eventId: Type.Number(),
  /** What she weighed before it, in grams like the points: more than now after a loss, less after a gain. */
  referenceWeight: Type.Number(),
  /** The last weigh-in before the change. */
  since: Type.String({ format: 'date-time' }),
});
export type SuddenWeightChangeDTO = Static<typeof SuddenWeightChangeSchema>;

export const WeightTrendsResponseSchema = Type.Object({
  points: Type.Array(WeightTrendPointSchema),
  untrackedIntervals: Type.Array(UntrackedIntervalSchema),
  untrackedDayIntervals: Type.Array(UntrackedIntervalSchema),
  rangeStart: Type.String({ format: 'date-time' }),
  rangeEnd: Type.String({ format: 'date-time' }),
  todayTracked: Type.Boolean(),
  /** The target weight in effect now, in grams like the points; null when none is set. */
  targetWeight: Type.Union([Type.Number(), Type.Null()]),
  /** Null when there is none, and when too few days were weighed to tell. */
  suddenChange: Type.Union([SuddenWeightChangeSchema, Type.Null()]),
});
export type WeightTrendsResponseDTO = Static<typeof WeightTrendsResponseSchema>;

/** Timeline badge row: seconds from sample indices; `elimination_type` comes from persisted segments. */
export interface LitterboxEliminationBadgeSegment {
  elimination_type: 'urination' | 'defecation';
  start_s: number;
  end_s: number;
}

// Water trends
export const WaterTrendParamsSchema = Type.Object({ petId: Type.Number() });
export type WaterTrendParamsDTO = Static<typeof WaterTrendParamsSchema>;

export const WaterTrendQuerySchema = Type.Object({
  days: TrendWindowDaysSchema,
  timezone: Type.Optional(Type.String()),
});
export type WaterTrendQueryDTO = Static<typeof WaterTrendQuerySchema>;

const DailyMetricTrendDaySchema = Type.Object({
  date: Type.String(),
  amount: Type.Number(),
  tracked: Type.Boolean(),
  /** The day's band; null when none applies. */
  lowerBound: Type.Union([Type.Number(), Type.Null()]),
  upperBound: Type.Union([Type.Number(), Type.Null()]),
  averageWeight: Type.Number(),
});
export type DailyMetricTrendDayDTO = Static<typeof DailyMetricTrendDaySchema>;

export const WaterTrendsResponseSchema = Type.Array(DailyMetricTrendDaySchema);
export type WaterTrendsResponseDTO = Static<typeof WaterTrendsResponseSchema>;

export const FoodTrendParamsSchema = Type.Object({ petId: Type.Number() });
export type FoodTrendParamsDTO = Static<typeof FoodTrendParamsSchema>;

export const FoodTrendQuerySchema = Type.Object({
  days: TrendWindowDaysSchema,
  timezone: Type.Optional(Type.String()),
});
export type FoodTrendQueryDTO = Static<typeof FoodTrendQuerySchema>;

export const FoodTrendsResponseSchema = Type.Array(DailyMetricTrendDaySchema);
export type FoodTrendsResponseDTO = Static<typeof FoodTrendsResponseSchema>;

// Litterbox trends
export const LitterboxTrendParamsSchema = Type.Object({ petId: Type.Number() });
export type LitterboxTrendParamsDTO = Static<typeof LitterboxTrendParamsSchema>;

export const LitterboxTrendQuerySchema = Type.Object({
  startTime: Type.String({ format: 'date-time' }),
  endTime: Type.String({ format: 'date-time' }),
  timezone: Type.Optional(Type.String()),
  detail: Type.Optional(Type.Boolean()),
});
export type LitterboxTrendQueryDTO = Static<typeof LitterboxTrendQuerySchema>;

const LitterboxTrendEventSchema = Type.Object({
  type: LitterboxUseEliminationTypeSchema,
  timestamp: Type.String(),
  straining: Type.Optional(Type.Boolean()),
  id: Type.Optional(Type.Number()),
  duration: Type.Optional(Type.Number()),
  elimination_weight: Type.Optional(Type.Number()),
  human_reviewed: Type.Optional(Type.Boolean()),
  device_id: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  bout_durations: Type.Optional(
    Type.Object({
      urination: Type.Optional(Type.Number()),
      defecation: Type.Optional(Type.Number()),
    }),
  ),
});

const LitterboxDailySummarySchema = Type.Object({
  urinationCount: Type.Number(),
  defecationCount: Type.Number(),
  bothCount: Type.Number(),
  noEliminationCount: Type.Number(),
  unknownCount: Type.Number(),
  strainingCount: Type.Number(),
  totalEliminationWeight: Type.Number(),
  avgEliminationWeight: Type.Union([Type.Number(), Type.Null()]),
  medianEliminationWeight: Type.Union([Type.Number(), Type.Null()]),
  avgDuration: Type.Union([Type.Number(), Type.Null()]),
  medianDuration: Type.Union([Type.Number(), Type.Null()]),
  maxDuration: Type.Union([Type.Number(), Type.Null()]),
});
export type LitterboxDailySummaryDTO = Static<
  typeof LitterboxDailySummarySchema
>;

const LitterboxChartPointSchema = Type.Object({
  timestamp: Type.String(),
  value: Type.Number(),
  eventId: Type.Optional(Type.Number()),
  straining: Type.Optional(Type.Boolean()),
});
export type LitterboxChartPointDTO = Static<typeof LitterboxChartPointSchema>;

const LitterboxDailyCountPointSchema = Type.Object({
  date: Type.String(),
  value: Type.Number(),
});
export type LitterboxDailyCountPointDTO = Static<
  typeof LitterboxDailyCountPointSchema
>;

const LitterboxTrendAnalyticsSchema = Type.Object({
  dailyUrinationCount: Type.Array(LitterboxDailyCountPointSchema),
  dailyDefecationCount: Type.Array(LitterboxDailyCountPointSchema),
  urinationDurationPoints: Type.Array(LitterboxChartPointSchema),
  defecationDurationPoints: Type.Array(LitterboxChartPointSchema),
  urinationWeightPoints: Type.Array(LitterboxChartPointSchema),
  defecationWeightPoints: Type.Array(LitterboxChartPointSchema),
  combinedEliminationWeightPoints: Type.Array(LitterboxChartPointSchema),
});
export type LitterboxTrendAnalyticsDTO = Static<
  typeof LitterboxTrendAnalyticsSchema
>;

export const LitterboxTrendsResponseSchema = Type.Object({
  days: Type.Array(
    Type.Object({
      date: Type.String(),
      tracked: Type.Boolean(),
      events: Type.Array(LitterboxTrendEventSchema),
      summary: Type.Optional(LitterboxDailySummarySchema),
    }),
  ),
  lastPee: Type.Union([Type.String(), Type.Null()]),
  lastPoop: Type.Union([Type.String(), Type.Null()]),
  analytics: Type.Optional(LitterboxTrendAnalyticsSchema),
});
export type LitterboxTrendsResponseDTO = Static<
  typeof LitterboxTrendsResponseSchema
>;
