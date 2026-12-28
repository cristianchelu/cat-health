import type { EventType, GetEventListItemDTO } from 'shared';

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
}

export const NO_EVENT_FILTER: EventFilter = {
  eventType: null,
  needsAttention: false,
};

export function isFilteringEvents(filter: EventFilter): boolean {
  return filter.eventType !== null || filter.needsAttention;
}

export function passesEventFilter(
  event: GetEventListItemDTO,
  filter: EventFilter,
): boolean {
  if (filter.eventType !== null && event.data.type !== filter.eventType) {
    return false;
  }
  return !filter.needsAttention || event.attention.length > 0;
}
