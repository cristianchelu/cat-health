import {
  EventAttributionSourceSchema,
  type EventAttributionSourceDTO,
  type GetEventListItemDTO,
} from './schemas/api/events.ts';

/**
 * What each attribution source knows about which pet it was. A chip read names
 * the pet its tag is linked to and a person names the pet they saw; a
 * recognizer or a weight match infers the pet and can be wrong.
 */
const ATTRIBUTION_CERTAINTY = {
  microchip: 'known',
  manual: 'known',
  recognizer: 'guessed',
  weight: 'guessed',
} as const satisfies Record<EventAttributionSourceDTO, 'known' | 'guessed'>;

/** The sources `ATTRIBUTION_CERTAINTY` counts as knowing, for filters that select on them. */
export const POSITIVE_ATTRIBUTION_SOURCES: readonly EventAttributionSourceDTO[] =
  EventAttributionSourceSchema.anyOf
    .map((literal) => literal.const)
    .filter((source) => ATTRIBUTION_CERTAINTY[source] === 'known');

type AttributedEvent = Pick<GetEventListItemDTO, 'pet_id' | 'attributed_by'>;

/** Whether the event names a pet by a source that knows it. */
export function isPetPositivelyIdentified(event: AttributedEvent): boolean {
  return (
    event.pet_id != null &&
    event.attributed_by != null &&
    ATTRIBUTION_CERTAINTY[event.attributed_by] === 'known'
  );
}

/** Whether the event's pet, or its absence, is an inference that can be wrong. */
export function isPetGuessed(
  event: Pick<GetEventListItemDTO, 'attributed_by'>,
): boolean {
  return (
    event.attributed_by != null &&
    ATTRIBUTION_CERTAINTY[event.attributed_by] === 'guessed'
  );
}

type ReviewableEvent = Pick<
  GetEventListItemDTO,
  'pet_id' | 'attributed_by' | 'human_reviewed'
>;

/**
 * Whether the event's pet can be taken as ground truth, as a recognizer's
 * reference photo must be: a source that knows it named the pet, or a person
 * reviewed the event and left a pet on it.
 */
export function isPetConfirmed(event: ReviewableEvent): boolean {
  return (
    event.pet_id != null &&
    (event.human_reviewed || isPetPositivelyIdentified(event))
  );
}

/**
 * The mark an event earns. `reviewed`: a person entered the event, or looked at
 * all of it (type, readings and pet) and confirmed or corrected it.
 * `pet-identified`: the pet is positively identified but nobody checked the
 * readings. `none`: the pet is a guess nobody reviewed, or nobody named one.
 */
export type EventCheckState = 'none' | 'pet-identified' | 'reviewed';

export function eventCheckState(event: ReviewableEvent): EventCheckState {
  if (event.human_reviewed) return 'reviewed';
  if (isPetPositivelyIdentified(event)) return 'pet-identified';
  return 'none';
}
