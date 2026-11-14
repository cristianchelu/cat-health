import { literalUnion } from './schemas/runtimeSchema.ts';
import type { EventType } from './schemas/api/eventData.ts';

/** How exact an event's `timestamp` is when it is not exact; null means exact. */
export const TIMESTAMP_PRECISIONS = [
  'day',
  'month',
  'year',
  'unknown',
] as const;
export type TimestampPrecision = (typeof TIMESTAMP_PRECISIONS)[number];
export const TimestampPrecisionSchema = literalUnion(TIMESTAMP_PRECISIONS);

/**
 * The rough times each event type may carry. A type listed with any is one
 * whose time a person states, so only those take a rough or corrected time.
 * Types that are summed by day allow `day` at most: a day-precision event sits
 * on the right day for every total, a month-precision one would not.
 */
export const EVENT_TIMESTAMP_PRECISIONS: Record<
  EventType,
  readonly TimestampPrecision[]
> = {
  weight_measurement: ['day'],
  water_intake: ['day'],
  litterbox_use: [],
  food_intake: ['day'],
  food_served: [],
  litterbox_maintenance: ['day'],
  device_connectivity: [],
  device_enablement: [],
  pet_presence: [],
  intake_target: [],
  weight_target: [],
};

/** Whether an event of `type` may be stored with `precision`; exact is always allowed. */
export function allowsTimestampPrecision(
  type: EventType,
  precision: TimestampPrecision | null,
): boolean {
  if (precision === null) return true;
  return EVENT_TIMESTAMP_PRECISIONS[type].includes(precision);
}

/** Whether a person may set this event's time: a type in `EVENT_TIMESTAMP_PRECISIONS`, logged by hand. */
export function isStatedTime(
  type: EventType,
  deviceId: number | null,
): boolean {
  return deviceId === null && EVENT_TIMESTAMP_PRECISIONS[type].length > 0;
}

/**
 * Where a rough time is stored: noon in `timezone` on `calendarDate`
 * (`yyyy-MM-dd`), the first day the rough time covers. Noon keeps the instant
 * on that calendar day when it is read in any zone up to 11 hours away;
 * midnight would slip to the day before.
 */
export function roughTimestamp(calendarDate: string, timezone: string): Date {
  const [year, month, day] = calendarDate.split('-').map(Number);
  const utcNoon = Date.UTC(year, month - 1, day, 12);
  // No zone changes its offset around midday, so the offset at UTC noon is the
  // offset at local noon.
  return new Date(utcNoon - zoneOffsetMs(new Date(utcNoon), timezone));
}

function zoneOffsetMs(at: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value);
  const wallClockAsUtc = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
  );
  return wallClockAsUtc - Math.floor(at.getTime() / 60_000) * 60_000;
}
