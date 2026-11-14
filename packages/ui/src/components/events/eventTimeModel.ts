import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { roughTimestamp, type TimestampPrecision } from 'shared';

/**
 * An event's time while it is being edited, as the fields hold it: the first
 * day it covers (`yyyy-MM-dd`), the time of day (`HH:mm`, empty unless
 * exact), and how exact it is.
 */
export interface EventTimeDraft {
  date: string;
  time: string;
  precision: TimestampPrecision | null;
}

/** What the API stores for a time. */
export interface StatedTime {
  timestamp: string;
  timestamp_precision: TimestampPrecision | null;
}

/** The draft a stored time starts from, read in `timezone`. */
export function eventTimeDraftOf(
  timestamp: string,
  precision: TimestampPrecision | null,
  timezone: string,
): EventTimeDraft {
  const at = new Date(timestamp);
  return {
    date: formatInTimeZone(at, timezone, 'yyyy-MM-dd'),
    time: precision === null ? formatInTimeZone(at, timezone, 'HH:mm') : '',
    precision,
  };
}

/**
 * The time a draft stands for, or undefined while it is incomplete: an exact
 * time needs its time of day, every other precision a date. An unknown date
 * keeps `fallback`, the time the event already had.
 */
export function statedTimeOf(
  draft: EventTimeDraft,
  timezone: string,
  fallback: string,
): StatedTime | undefined {
  if (draft.precision === 'unknown') {
    return { timestamp: fallback, timestamp_precision: 'unknown' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) return undefined;
  if (draft.precision !== null) {
    return {
      timestamp: roughTimestamp(draft.date, timezone).toISOString(),
      timestamp_precision: draft.precision,
    };
  }
  if (!/^\d{2}:\d{2}$/.test(draft.time)) return undefined;
  return {
    timestamp: fromZonedTime(
      `${draft.date}T${draft.time}`,
      timezone,
    ).toISOString(),
    timestamp_precision: null,
  };
}

/** Whether two drafts stand for the same stored time. */
export function sameEventTime(a: EventTimeDraft, b: EventTimeDraft): boolean {
  return a.date === b.date && a.time === b.time && a.precision === b.precision;
}
