import type { ExpressionBuilder } from 'kysely';

import type { Database } from '../../database/index.ts';
import type { Event } from '../../database/types/EventTable.ts';

/**
 * Whether a person has the last word on who caused an event: they answered
 * that ("can't tell" is an answer too) or checked the whole event. No machine
 * changes who it was after that.
 */
export function isWhoAnswered({
  attributed_by,
  human_reviewed,
}: Pick<Event, 'attributed_by' | 'human_reviewed'>): boolean {
  return human_reviewed || attributed_by === 'manual';
}

/** `isWhoAnswered` as a query condition, true or false on every row. */
export function whoAnswered(eb: ExpressionBuilder<Database, 'event'>) {
  return eb.or([
    eb('human_reviewed', '=', true),
    eb.and([
      eb('attributed_by', 'is not', null),
      eb('attributed_by', '=', 'manual'),
    ]),
  ]);
}

/** Events that name no pet yet and that a source knowing it may still name. */
export function openToPet(eb: ExpressionBuilder<Database, 'event'>) {
  return eb.and([
    eb('pet_id', 'is', null),
    eb('caused_by', 'in', ['pet', 'unknown']),
    eb.not(whoAnswered(eb)),
  ]);
}
