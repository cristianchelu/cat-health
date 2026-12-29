import { queryOptions, useQuery } from '@tanstack/react-query';
import type { EventType, GetEventsQueryDTO } from 'shared';

import { getEvents, getFirstEventTime } from '@/api/pets';
import { useRegionalPreferences } from '@/hooks/context/useRegionalPreferences';
import {
  addCalendarDays,
  dateRangeToTimeRange,
  formatCalendarDate,
  type DateRange,
} from '@/lib/utils';

/** Whose events a list shows, and which of them. */
export interface EventScope {
  owner: 'pet' | 'device';
  id: number;
  /** Only those a person still has to settle. */
  needsAttention: boolean;
  /** The deleted ones in place of the others. */
  deleted: boolean;
}

const LIST_KEYS = { pet: 'petEvents', device: 'deviceEvents' } as const;

function scopeQuery({
  owner,
  id,
  needsAttention,
  deleted,
}: EventScope): GetEventsQueryDTO {
  return {
    ...(owner === 'pet' ? { pet_id: id } : { device_id: id }),
    ...(needsAttention && { needs_attention: true }),
    ...(deleted && { deleted: true }),
  };
}

export function eventListQuery(
  scope: EventScope,
  range: DateRange,
  timezone: string,
) {
  const { owner, id, needsAttention, deleted } = scope;
  return queryOptions({
    queryKey: [
      LIST_KEYS[owner],
      id,
      range,
      timezone,
      { needsAttention, deleted },
    ],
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

  const { startTime, endTime } = dateRangeToTimeRange(
    { startDate: near, endDate: step === 1 ? today : near, type: 'custom' },
    timezone,
  );
  const found = await getFirstEventTime({
    ...scopeQuery(scope),
    ...(eventType && { eventType }),
    ...(step === 1 && { startTime }),
    endTime,
    order: step === 1 ? 'asc' : 'desc',
  });
  return found && formatCalendarDate(new Date(found), timezone);
}
