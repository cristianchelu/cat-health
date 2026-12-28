import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { EventType, GetEventListItemDTO } from 'shared';

import type { SwipeStep } from '@/components/ui/SwipePager';
import {
  eventListQuery,
  findNearestDay,
  type EventScope,
} from '@/hooks/queries/eventListQueries';
import { useRegionalPreferences } from '@/hooks/context/useRegionalPreferences';
import { addCalendarDays, formatCalendarDate } from '@/lib/utils';
import type { EventNeighbours } from './EventDetailsModal';
import { BROWSE_REUSE_MS, eventDetailQuery } from './useEventDetail';

/** How close to an end the next day is fetched. */
const LOOKAHEAD = 3;

interface Run {
  id: number;
  /**
   * Oldest first. Fixed when the popup opens: an answer that moves an event to
   * another pet must not pull it out from under the reader.
   */
  events: GetEventListItemDTO[];
  index: number;
  /** The days loaded so far, or null once there is nothing beyond. */
  firstDay: string | null;
  lastDay: string | null;
}

function withDay(
  run: Run,
  step: SwipeStep,
  day: string | null,
  events: GetEventListItemDTO[],
): Run {
  if (step === 1) {
    return { ...run, events: [...run.events, ...events], lastDay: day };
  }
  return {
    ...run,
    events: [...events, ...run.events],
    index: run.index + events.length,
    firstDay: day,
  };
}

interface UseEventBrowseOptions {
  scope: EventScope;
  /** The one kind shown, or null for all of them. */
  eventType: EventType | null;
  /** What the list itself leaves out. */
  includes: (event: GetEventListItemDTO) => boolean;
  onDayChange: (day: string) => void;
}

/** A list's events as one line through time, day after day. */
export function useEventBrowse({
  scope,
  eventType,
  includes,
  onDayChange,
}: UseEventBrowseOptions) {
  const queryClient = useQueryClient();
  const { timezone } = useRegionalPreferences();
  const [run, setRun] = React.useState<Run | null>(null);
  const lastRunId = React.useRef(0);
  const loading = React.useRef(new Set<string>());

  const dayOf = (event: GetEventListItemDTO) =>
    formatCalendarDate(new Date(event.timestamp), timezone);

  const loadDay = async (day: string) => {
    const { data } = await queryClient.fetchQuery({
      ...eventListQuery(
        scope,
        { startDate: day, endDate: day, type: 'day' },
        timezone,
      ),
      staleTime: BROWSE_REUSE_MS,
    });
    return data.filter(includes).reverse();
  };

  const loadBeyond = async (edge: string, step: SwipeStep) => {
    const nextDay = addCalendarDays(edge, step, timezone);
    if (nextDay > formatCalendarDate(new Date(), timezone)) {
      return { day: null, events: [] };
    }
    const events = await loadDay(nextDay);
    if (events.length > 0) return { day: nextDay, events };
    const day = await findNearestDay(scope, eventType, nextDay, step, timezone);
    return { day, events: day === null ? [] : await loadDay(day) };
  };

  const extend = async (from: Run, step: SwipeStep) => {
    const edge = step === 1 ? from.lastDay : from.firstDay;
    const load = `${from.id}:${step}`;
    if (edge === null || loading.current.has(load)) return;
    loading.current.add(load);
    try {
      const { day, events } = await loadBeyond(edge, step);
      setRun((now) =>
        now?.id === from.id ? withDay(now, step, day, events) : now,
      );
    } catch {
      // The edge has not moved, so the next step asks again.
    } finally {
      loading.current.delete(load);
    }
  };

  const prepare = React.useEffectEvent((shown: Run) => {
    if (shown.index < LOOKAHEAD) void extend(shown, -1);
    if (shown.index >= shown.events.length - LOOKAHEAD) void extend(shown, 1);
    // The neighbours load themselves; these are the ones behind them.
    for (const event of [
      shown.events[shown.index - 2],
      shown.events[shown.index + 2],
    ]) {
      if (event) void queryClient.prefetchQuery(eventDetailQuery(event.id));
    }
  });
  React.useEffect(() => {
    if (run) prepare(run);
  }, [run]);

  const current = run?.events[run.index] ?? null;

  const open = (
    event: GetEventListItemDTO,
    dayEvents: GetEventListItemDTO[],
  ) => {
    // A tap asks afresh; only going from one event to the next reuses.
    void queryClient.invalidateQueries({
      queryKey: eventDetailQuery(event.id).queryKey,
      refetchType: 'none',
    });
    const events = [...dayEvents].reverse();
    const day = dayOf(event);
    lastRunId.current += 1;
    setRun({
      id: lastRunId.current,
      events,
      index: events.findIndex((e) => e.id === event.id),
      firstDay: day,
      lastDay: day,
    });
  };

  const step = (direction: SwipeStep) => {
    if (!run || !current) return;
    const arriving = run.events[run.index + direction];
    if (!arriving) return;
    setRun({ ...run, index: run.index + direction });
    const day = dayOf(arriving);
    if (day !== dayOf(current)) onDayChange(day);
  };

  const positionInDay = () => {
    if (!run || !current) return undefined;
    const day = dayOf(current);
    const sameDay = run.events.filter((e) => dayOf(e) === day);
    return { index: sameDay.indexOf(current) + 1, total: sameDay.length };
  };

  const browse: EventNeighbours = {
    earlier: run?.events[run.index - 1],
    later: run?.events[run.index + 1],
    position: positionInDay(),
    onStep: step,
  };

  return { current, browse, open, close: () => setRun(null) };
}
