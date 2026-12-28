import { queryOptions, useQuery } from '@tanstack/react-query';
import type { EventType, GetEventsQueryDTO } from 'shared';

import { getEvents } from '@/api/pets';
import { useRegionalPreferences } from '@/hooks/context/useRegionalPreferences';
import {
  addCalendarDays,
  dateRangeToTimeRange,
  formatCalendarDate,
  type DateRange,
} from '@/lib/utils';

/** Whose events a list shows, and whether only those needing a person. */
export interface EventScope {
  owner: 'pet' | 'device';
  id: number;
  needsAttention: boolean;
}

const LIST_KEYS = { pet: 'petEvents', device: 'deviceEvents' } as const;

function scopeQuery({
  owner,
  id,
  needsAttention,
}: EventScope): GetEventsQueryDTO {
  return {
    ...(owner === 'pet' ? { pet_id: id } : { device_id: id }),
    ...(needsAttention && { needs_attention: true }),
  };
}

export function eventListQuery(
  scope: EventScope,
  range: DateRange,
  timezone: string,
) {
  const { owner, id, needsAttention } = scope;
  return queryOptions({
    queryKey: [LIST_KEYS[owner], id, range, timezone, { needsAttention }],
    queryFn: () =>
      getEvents({
        ...scopeQuery(scope),
        ...dateRangeToTimeRange(range, timezone),
        limit: 5000,
      }),
  });
}

export function useEventList(
  scope: EventScope,
  range: DateRange,
  enabled = true,
) {
  const { timezone } = useRegionalPreferences();
  return useQuery({
    ...eventListQuery(scope, range, timezone),
    enabled,
    // Keep the prior day while the range changes, but never another owner's.
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[0] === LIST_KEYS[scope.owner] &&
      previousQuery.queryKey[1] === scope.id
        ? previousData
        : undefined,
  });
}

/** Looked through before the whole record, which costs far more to search. */
const NEARBY_DAYS = 30;

/**
 * The closest day on one side of `day` that holds an event in the scope, or
 * null where the record ends.
 */
export async function findNearestDay(
  scope: EventScope,
  eventType: EventType | null,
  day: string,
  step: -1 | 1,
  timezone: string,
): Promise<string | null> {
  const today = formatCalendarDate(new Date(), timezone);
  const near = addCalendarDays(day, step, timezone);
  if (near > today) return null;

  const nearestWithin = async (far: string | null) => {
    const startDate = step === 1 ? near : far;
    const endDate = step === 1 ? (far ?? today) : near;
    const { startTime, endTime } = dateRangeToTimeRange(
      { startDate: startDate ?? endDate, endDate, type: 'custom' },
      timezone,
    );
    const { data } = await getEvents({
      ...scopeQuery(scope),
      ...(eventType && { eventType }),
      ...(startDate && { startTime }),
      endTime,
      order: step === 1 ? 'asc' : 'desc',
      limit: 1,
    });
    return data[0];
  };

  const nearby = addCalendarDays(day, step * NEARBY_DAYS, timezone);
  const found =
    (await nearestWithin(nearby > today ? today : nearby)) ??
    (nearby < today ? await nearestWithin(null) : undefined);
  return found ? formatCalendarDate(new Date(found.timestamp), timezone) : null;
}
