import type { Expression, ExpressionBuilder, SqlBool } from 'kysely';
import {
  ATTENTION_REASONS,
  type AttentionReasonDTO,
  GUESSED_ATTRIBUTION_SOURCES,
  isPetEvent,
  isPetGuessed,
  PET_EVENT_TYPES,
} from 'shared';

import type { Database } from '../../database/index.ts';
import type { Event } from '../../database/types/EventTable.ts';
import { isWhoAnswered, whoAnswered } from './personAnswers.ts';

type AttentionRow = Pick<
  Event,
  'pet_id' | 'caused_by' | 'attributed_by' | 'device_id' | 'human_reviewed'
> & { data: Pick<Event['data'], 'type'> };

/**
 * When a reason holds, for a row in hand and as a query condition that is true
 * or false on every row. Both read the event row alone.
 */
interface AttentionRule {
  holds: (row: AttentionRow) => boolean;
  where: (eb: ExpressionBuilder<Database, 'event'>) => Expression<SqlBool>;
}

/** Only what a device recorded about a pet asks who it was. */
const asksWho = (row: AttentionRow) =>
  isPetEvent(row.data.type) && row.device_id !== null && !isWhoAnswered(row);
const whereAsksWho = (eb: ExpressionBuilder<Database, 'event'>) =>
  eb.and([
    eb('type', 'in', PET_EVENT_TYPES),
    eb('device_id', 'is not', null),
    eb.not(whoAnswered(eb)),
  ]);

const RULES: Record<AttentionReasonDTO, AttentionRule> = {
  pet_unknown: {
    holds: (row) => asksWho(row) && row.caused_by === 'unknown',
    where: (eb) => eb.and([whereAsksWho(eb), eb('caused_by', '=', 'unknown')]),
  },
  pet_unconfirmed: {
    holds: (row) => asksWho(row) && row.pet_id !== null && isPetGuessed(row),
    where: (eb) =>
      eb.and([
        whereAsksWho(eb),
        eb('pet_id', 'is not', null),
        eb('attributed_by', 'is not', null),
        eb('attributed_by', 'in', GUESSED_ATTRIBUTION_SOURCES),
      ]),
  },
};

/** What a person still has to settle about an event. */
export function attentionReasons(row: AttentionRow): AttentionReasonDTO[] {
  return ATTENTION_REASONS.filter((reason) => RULES[reason].holds(row));
}

/**
 * Whose list an event needing attention belongs in: the pet it is guessed to
 * be, or every pet while nobody has named it. An unnamed event is in no pet's
 * ordinary list, so this is where someone reviewing a pet's day meets it, and
 * one answer settles it for all of them.
 */
export function couldBePet(
  eb: ExpressionBuilder<Database, 'event'>,
  petId: number,
) {
  return eb.or([eb('pet_id', '=', petId), eb('caused_by', '=', 'unknown')]);
}

/** Events with at least one attention reason. */
export function needsAttention(eb: ExpressionBuilder<Database, 'event'>) {
  return eb.or(ATTENTION_REASONS.map((reason) => RULES[reason].where(eb)));
}
