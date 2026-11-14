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
import type { EventData } from '../../domain/events.ts';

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
  raw_data: Buffer | null;
  human_verified: boolean;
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
};

export type Event<TData = EventData> = Selectable<EventTable<TData>>;
export type NewEvent<TData = EventData> = Insertable<EventTable<TData>>;
export type EventUpdate<TData = EventData> = Updateable<EventTable<TData>>;
