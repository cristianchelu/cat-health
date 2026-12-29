import type { EventDataDTO, GetEventDTO, GetEventListItemDTO } from 'shared';

import type { Event } from '../../database/types/EventTable.ts';
import type { EventData } from '../../domain/events.ts';
import { attentionReasons } from '../../services/events/eventAttention.ts';
import { parseStoredEventData } from '../../database/types/storedEventData.ts';

/**
 * Domain ↔ wire mapping for the event `data` payload.
 *
 * Identity functions today — deliberately cast-free, so they compile only
 * while the domain and DTO shapes stay mutually assignable. The day one of
 * them errors, the shapes have diverged: replace the identity for the
 * diverged variant with an explicit per-variant mapper (built as an object
 * literal, so excess-property checks flag field drift).
 */

export function eventDataToDto(data: EventData): EventDataDTO {
  return data;
}

export function eventDataFromDto(data: EventDataDTO): EventData {
  return data;
}

/**
 * The columns a list item is built from. `serializeEventListRow` takes a row of
 * exactly these, so reading one the list does not select fails to compile.
 */
export const EVENT_LIST_COLUMNS = [
  'id',
  'parent_event_id',
  'pet_id',
  'caused_by',
  'attributed_by',
  'device_id',
  'timestamp',
  'timestamp_precision',
  'recorded_at',
  'data',
  'human_reviewed',
  'note',
  'note_updated_at',
  'deleted_at',
] as const satisfies readonly (keyof Event)[];

type EventListRow = Pick<Event, (typeof EVENT_LIST_COLUMNS)[number]>;

/** A list row plus the sensor blob, which only detail and mutation responses carry. */
type EventRow = EventListRow & Pick<Event, 'raw_data'>;

/**
 * DB row → list-item wire DTO; `null` when the stored `data` blob fails the
 * storage contract. Lists leave out the sensor blob; detail views fetch
 * GET /events/:id for it.
 */
export function serializeEventListRow(
  row: EventListRow,
): GetEventListItemDTO | null {
  const data = parseStoredEventData(row.data);
  if (!data) return null;

  return {
    id: row.id,
    parent_event_id: row.parent_event_id,
    pet_id: row.pet_id,
    caused_by: row.caused_by,
    attributed_by: row.attributed_by,
    device_id: row.device_id,
    timestamp: row.timestamp.toISOString(),
    timestamp_precision: row.timestamp_precision,
    recorded_at: row.recorded_at?.toISOString() ?? null,
    data: eventDataToDto(data),
    human_reviewed: row.human_reviewed,
    attention: attentionReasons(row),
    note: row.note,
    note_updated_at: row.note_updated_at?.toISOString() ?? null,
    deleted: row.deleted_at !== null,
  };
}

/** DB row → full wire DTO (detail/mutation responses); `null` when the stored `data` blob fails the storage contract. */
export function serializeEventRow(row: EventRow): GetEventDTO | null {
  const base = serializeEventListRow(row);
  if (!base) return null;

  return {
    ...base,
    raw_data: row.raw_data ? Array.from(row.raw_data) : null,
  };
}

/** For rows the server just wrote or that must exist intact — corrupt data is a 500, not a skip. */
export function requireSerializedEventRow(row: EventRow): GetEventDTO {
  const serialized = serializeEventRow(row);
  if (!serialized) {
    throw new Error(`Invalid event data for event ${row.id}`);
  }
  return serialized;
}
