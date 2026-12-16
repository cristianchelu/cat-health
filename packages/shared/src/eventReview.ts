import type {
  EventAttributionSourceDTO,
  GetEventListItemDTO,
} from './schemas/api/events.ts';
import type { EventType } from './schemas/api/eventData.ts';

/** The attribution sources `isPetPositivelyIdentified` trusts, for filters that select on them. */
export const POSITIVE_ATTRIBUTION_SOURCES = [
  'microchip',
  'manual',
] as const satisfies readonly EventAttributionSourceDTO[];

/**
 * Whether the event names a pet that is known rather than guessed. A chip read
 * or a person naming the pet cannot misname it; a recognizer or a weight match
 * can. An event with no attribution, or a chip no pet is linked to, names no
 * pet to trust.
 */
export function isPetPositivelyIdentified(
  event: Pick<GetEventListItemDTO, 'pet_id' | 'attributed_by'>,
): boolean {
  return (
    event.pet_id != null &&
    POSITIVE_ATTRIBUTION_SOURCES.some(
      (source) => source === event.attributed_by,
    )
  );
}

/** Events about the system rather than anything a pet did; they carry no mark. */
const SYSTEM_EVENT_TYPES: readonly EventType[] = [
  'device_connectivity',
  'device_enablement',
];

/**
 * The mark an event earns. `reviewed`: a person entered the event, or looked at
 * all of it (type, readings and pet) and confirmed or corrected it.
 * `pet-identified`: the pet is positively identified but nobody checked the
 * readings. `none`: the pet is a guess nobody reviewed, or the event is about
 * the system rather than a pet.
 */
export type EventCheckState = 'none' | 'pet-identified' | 'reviewed';

export function eventCheckState(
  event: Pick<
    GetEventListItemDTO,
    'data' | 'pet_id' | 'attributed_by' | 'human_reviewed'
  >,
): EventCheckState {
  if (SYSTEM_EVENT_TYPES.includes(event.data.type)) return 'none';
  if (event.human_reviewed) return 'reviewed';
  if (isPetPositivelyIdentified(event)) return 'pet-identified';
  return 'none';
}
