import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import type { GetEventListItemDTO } from 'shared';

import { getEventById } from '@/api/pets';
import type { AdvancedSignal } from './EventAdvancedDetails';
import { decodeLitterboxRawData } from './decodeLitterboxRawData';
import { decodeWaterRawData } from './decodeWaterRawData';

/** How long an answer is reused while going from one event to the next. */
export const BROWSE_REUSE_MS = 60_000;

export function eventDetailQuery(eventId: number) {
  return {
    queryKey: ['event', eventId],
    queryFn: () => getEventById(eventId),
    staleTime: BROWSE_REUSE_MS,
  };
}

/**
 * The event as the server holds it now, over the list row it was opened from,
 * with its children and its decoded signal.
 */
export function useEventDetail(row: GetEventListItemDTO, enabled = true) {
  const { data: eventFromServer } = useQuery({
    ...eventDetailQuery(row.id),
    enabled,
  });
  const displayEvent = eventFromServer ?? row;
  const children =
    eventFromServer && 'children' in eventFromServer
      ? eventFromServer.children
      : undefined;

  /* Only the detail carries `raw_data`. Decoded once, so the menu entry and the
     page it opens agree on whether there is a trace to look at. */
  const advancedSignal = React.useMemo<AdvancedSignal | null>(() => {
    const raw = eventFromServer?.raw_data;
    switch (displayEvent.data.type) {
      case 'litterbox_use': {
        const decoded = decodeLitterboxRawData(raw);
        return decoded && decoded.weights.length > 0
          ? { type: 'litterbox_use', decoded }
          : null;
      }
      case 'water_intake': {
        const decoded = decodeWaterRawData(raw);
        return decoded && decoded.weights.length > 0
          ? { type: 'water_intake', decoded }
          : null;
      }
      default:
        return null;
    }
  }, [displayEvent, eventFromServer]);

  return { displayEvent, children, advancedSignal };
}
