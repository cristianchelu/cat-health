import type {
  ColumnType,
  Generated,
  GeneratedAlways,
  Insertable,
  Selectable,
  Updateable,
} from 'kysely';
import type {
  EventAttributionSourceDTO,
  EventCauseDTO,
  TimestampPrecision,
} from 'shared';
import type { EventData, EventProviderData } from '../../domain/events.ts';

export type EventTable<TData = EventData> = {
  id: Generated<number>;
  parent_event_id: number | null;
  /** `data.type`, mirrored by a generated column so queries and partial indexes can name it. */
  // TODO: Migrate type to root once kysely gets discriminated union support
  //       https://github.com/kysely-org/kysely/issues/577
  //       Until then `data.type` is the discriminant; this column narrows nothing.
  type: GeneratedAlways<EventData['type']>;
  pet_id: number | null;
  /**
   * What caused the event: `unknown` until something decides, `pet` when an
   * animal of ours did it (with `pet_id` naming which, or null when we know it
   * was a pet but not which), or a non-pet cause. A DB CHECK allows a `pet_id`
   * only alongside `pet`.
   *
   * `Generated` because the column defaults to `'unknown'` — insert sites with
   * no opinion simply omit it.
   */
  caused_by: Generated<EventCauseDTO>;
  /** How the cause was established; null while nothing has decided. */
  attributed_by: EventAttributionSourceDTO | null;
  device_id: number | null;
  /** When the event took effect, which for a backdated entry is not when it was written. */
  timestamp: Date;
  /** How exact `timestamp` is; null means exact. */
  timestamp_precision: Generated<TimestampPrecision | null>;
  /**
   * When the row was written; null only on rows older than the column. Every
   * insert must state it and nothing may change it, so the type requires it on
   * insert and forbids it on update.
   */
  recorded_at: ColumnType<Date | null, Date, never>;
  data: TData;
  /**
   * The key the event's source gives the record it came from, unique per
   * device; null on events nothing outside this app names. Written once, by
   * the insert, as is `provider_data`.
   */
  external_id: ColumnType<string | null, string | null | undefined, never>;
  /** How the source described the event, alongside `external_id`. */
  provider_data: ColumnType<
    EventProviderData | null,
    EventProviderData | null | undefined,
    never
  >;
  raw_data: Buffer | null;
  /**
   * Whether a person reviewed the event; `eventCheckState` owns what that
   * means. Defaults to false, so device paths leave it out.
   */
  human_reviewed: Generated<boolean>;
  /**
   * The owner's free-text note about this event, or null when none was left.
   * One per event — re-editing overwrites, clearing drops back to null.
   *
   * `Generated` because the column has no NOT NULL and no default: insert
   * sites that have no note simply omit both columns.
   */
  note: Generated<string | null>;
  /** When the note was last written; null whenever `note` is. */
  note_updated_at: Generated<Date | null>;
  /**
   * When a person deleted the event, or null. The `event` view leaves deleted
   * rows out; only what must see them reads `event_record`.
   */
  deleted_at: Generated<Date | null>;
};

export type Event<TData = EventData> = Selectable<EventTable<TData>>;
export type NewEvent<TData = EventData> = Insertable<EventTable<TData>>;
export type EventUpdate<TData = EventData> = Updateable<EventTable<TData>>;
