import type { Kysely } from 'kysely';

import type { Database } from '../../database/index.ts';
import type {
  HistoryLine,
  NewHistoryLine,
} from '../../database/types/EventHistoryTable.ts';
import {
  type EventAttributionColumns,
  isNonPetCause,
  isResolvedCause,
} from '../../domain/eventAttribution.ts';
import { isWhoAnswered } from '../events/personAnswers.ts';
import { nameVisitWeight } from '../litterbox/visitWeight.ts';
import {
  isWeightMatch,
  resolveAttribution,
  type Statement,
} from './resolveWho.ts';

/** A line without the event it is about and the time it was written. */
export type HistoryInput = Omit<NewHistoryLine, 'event_id' | 'created_at'>;

/** Everything said and done about an event, oldest first. */
export function loadHistory(
  db: Kysely<Database>,
  eventId: number,
): Promise<HistoryLine[]> {
  return db
    .selectFrom('event_history')
    .selectAll()
    .where('event_id', '=', eventId)
    .orderBy('id')
    .execute();
}

/** Adds lines to an event's history without acting on them. */
export async function insertLines(
  db: Kysely<Database>,
  eventId: number,
  lines: readonly HistoryInput[],
): Promise<HistoryLine[]> {
  if (lines.length === 0) return [];
  const createdAt = new Date();
  return db
    .insertInto('event_history')
    .values(
      lines.map((line) => ({
        ...line,
        event_id: eventId,
        created_at: createdAt,
      })),
    )
    .returningAll()
    .execute();
}

/** The lines a source's own judgement is read from. */
export const answersOf = (lines: readonly HistoryLine[]): HistoryLine[] =>
  lines.filter(({ action }) => action === 'answer');

const says = ({
  analyzer,
  result,
  inputs,
}: Pick<HistoryInput, 'analyzer' | 'result' | 'inputs'>) =>
  JSON.stringify([analyzer, result, inputs ?? null]);

export interface RecordedVerdict {
  /** The event's history, the new line included, oldest first. */
  history: HistoryLine[];
  before: EventAttributionColumns;
  after: EventAttributionColumns;
}

/**
 * Adds a verdict to a stored event and settles anew who caused it. A verdict
 * that repeats its source's last one is not stored again, so a pass over
 * unchanged visits writes nothing. Null when the event is gone.
 */
export function recordVerdict(
  db: Kysely<Database>,
  eventId: number,
  verdict: HistoryInput,
): Promise<RecordedVerdict | null> {
  return db.transaction().execute(async (trx) => {
    const [before, history, pets] = await Promise.all([
      trx
        .selectFrom('event')
        .select(['pet_id', 'caused_by', 'attributed_by', 'human_reviewed'])
        .where('id', '=', eventId)
        .executeTakeFirst(),
      loadHistory(trx, eventId),
      trx.selectFrom('pet').select('id').execute(),
    ]);
    if (!before) return null;

    const stored = answersOf(history);
    const previous = stored.findLast(({ source }) => source === verdict.source);
    const repeats = previous !== undefined && says(previous) === says(verdict);
    const added = repeats ? [] : await insertLines(trx, eventId, [verdict]);
    const verdicts = [...stored, ...added];
    // One that only says what was left gives no reason to ask again who.
    if (
      verdict.result.candidates === undefined ||
      isWhoAnswered(before) ||
      isSettledElsewhere(before, verdicts)
    ) {
      return { history: [...history, ...added], before, after: before };
    }

    const existing = new Set(pets.map((pet) => pet.id));
    const after = resolveAttribution(
      verdicts.map((statement) => withoutPetsGone(statement, existing)),
    );
    if (
      after.pet_id !== before.pet_id ||
      after.caused_by !== before.caused_by ||
      after.attributed_by !== before.attributed_by
    ) {
      await trx
        .updateTable('event')
        .set(after)
        .where('id', '=', eventId)
        .execute();
      await nameVisitWeight(trx, eventId, after);
    }
    return { history: [...history, ...added], before, after };
  });
}

/** A verdict outlives the pets it named; one deleted since cannot be the answer. */
function withoutPetsGone(
  { source, result }: Statement,
  existing: ReadonlySet<number>,
): Statement {
  const candidates = result.candidates?.filter((id) => existing.has(id));
  return {
    source,
    result: { ...result, ...(candidates ? { candidates } : {}) },
  };
}

/**
 * Whether the event's cause is not the verdicts' to change: it was no pet, or it
 * rests on something that left no verdict (a chip, a cloud's pick).
 */
function isSettledElsewhere(
  { caused_by, attributed_by }: EventAttributionColumns,
  verdicts: readonly Statement[],
): boolean {
  if (!isResolvedCause(caused_by)) return false;
  if (isNonPetCause(caused_by)) return true;
  switch (attributed_by) {
    case 'recognizer':
      return !verdicts.some(({ source }) => source === 'recognizer');
    // Visits from before sources were stored were all matched by weight.
    case 'weight':
    case null:
      return !verdicts.some(isWeightMatch);
    default:
      return true;
  }
}
