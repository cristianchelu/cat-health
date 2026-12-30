import type { EventType, GetEventListItemDTO } from 'shared';

import type { TranslationKey } from '@/lib/translationKey';

export const FILTERABLE_EVENT_TYPES = [
  'litterbox_use',
  'litterbox_maintenance',
  'water_intake',
  'food_intake',
  'food_served',
] as const satisfies readonly EventType[];
export type FilterableEventType = (typeof FILTERABLE_EVENT_TYPES)[number];

/** What an event list is narrowed to. */
export interface EventFilter {
  eventType: FilterableEventType | null;
  /** Only events a person still has to settle. */
  needsAttention: boolean;
  /** The deleted events in place of the others. */
  deleted: boolean;
}

export const NO_EVENT_FILTER: EventFilter = {
  eventType: null,
  needsAttention: false,
  deleted: false,
};

export function isFilteringEvents(filter: EventFilter): boolean {
  return filter.eventType !== null || filter.needsAttention || filter.deleted;
}

export function passesEventFilter(
  event: GetEventListItemDTO,
  filter: EventFilter,
): boolean {
  if (event.deleted !== filter.deleted) return false;
  if (filter.eventType !== null && event.data.type !== filter.eventType) {
    return false;
  }
  return !filter.needsAttention || event.attention.length > 0;
}

/** What a list left with no events says. */
export function emptyEventsKey(
  filter: EventFilter,
  unfiltered: TranslationKey,
): TranslationKey {
  const { eventType, needsAttention, deleted } = filter;
  if (!isFilteringEvents(filter)) return unfiltered;
  if (eventType !== null || (needsAttention && deleted)) {
    return 'event_filter.no_match';
  }
  return deleted ? 'event_filter.no_deleted' : 'event_filter.no_attention';
}
