import type { Kysely } from 'kysely';

import type { Database } from '../../database/index.ts';
import type {
  EventVerdict,
  NewEventVerdict,
} from '../../database/types/EventVerdictTable.ts';
import {
  type EventAttributionColumns,
  isNonPetCause,
  isResolvedCause,
} from '../../domain/eventAttribution.ts';
import { isWhoAnswered } from '../events/personAnswers.ts';
import {
  isWeightMatch,
  resolveAttribution,
  type Statement,
} from './resolveVerdicts.ts';

export type VerdictInput = Omit<NewEventVerdict, 'event_id' | 'created_at'>;

/** What deleting a visit's weight leaves on the visit, so no later pass takes it again. */
export const WEIGHT_REMOVED: VerdictInput = {
  source: 'person',
  analyzer: 'manual',
  result: { cat_weight_removed: true },
};

/** An event's verdicts, oldest first. */
export function loadVerdicts(
  db: Kysely<Database>,
  eventId: number,
): Promise<EventVerdict[]> {
  return db
    .selectFrom('event_verdict')
    .selectAll()
    .where('event_id', '=', eventId)
    .orderBy('id')
    .execute();
}

/** Stores the verdicts an event is born with; `recordVerdict` adds later ones. */
export async function insertVerdicts(
  db: Kysely<Database>,
  eventId: number,
  verdicts: readonly VerdictInput[],
): Promise<EventVerdict[]> {
  if (verdicts.length === 0) return [];
  const createdAt = new Date();
  return db
    .insertInto('event_verdict')
    .values(
      verdicts.map((verdict) => ({
        ...verdict,
        event_id: eventId,
        created_at: createdAt,
      })),
    )
    .returningAll()
    .execute();
}

const says = ({
  analyzer,
  result,
  inputs,
}: Pick<VerdictInput, 'analyzer' | 'result' | 'inputs'>) =>
  JSON.stringify([analyzer, result, inputs ?? null]);

export interface RecordedVerdict {
  /** The event's verdicts, the new one included, oldest first. */
  verdicts: EventVerdict[];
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
  verdict: VerdictInput,
): Promise<RecordedVerdict | null> {
  return db.transaction().execute(async (trx) => {
    const [before, stored, pets] = await Promise.all([
      trx
        .selectFrom('event')
        .select(['pet_id', 'caused_by', 'attributed_by', 'human_reviewed'])
        .where('id', '=', eventId)
        .executeTakeFirst(),
      loadVerdicts(trx, eventId),
      trx.selectFrom('pet').select('id').execute(),
    ]);
    if (!before) return null;

    const previous = stored.findLast(({ source }) => source === verdict.source);
    const repeats = previous !== undefined && says(previous) === says(verdict);
    const added = repeats ? [] : await insertVerdicts(trx, eventId, [verdict]);
    const verdicts = [...stored, ...added];
    // One that only says what was left gives no reason to ask again who.
    if (
      verdict.result.candidates === undefined ||
      isWhoAnswered(before) ||
      isSettledElsewhere(before, verdicts)
    ) {
      return { verdicts, before, after: before };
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
    return { verdicts, before, after };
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

/** The weight measured during a visit is its cat's, so it goes where the visit goes. */
export async function nameVisitWeight(
  db: Kysely<Database>,
  visitId: number,
  attribution: EventAttributionColumns,
): Promise<void> {
  await db
    .updateTable('event')
    .set(attribution)
    .where('parent_event_id', '=', visitId)
    .where('type', '=', 'weight_measurement')
    .execute();
}
