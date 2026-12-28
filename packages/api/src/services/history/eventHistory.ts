import type { Kysely } from 'kysely';

import type { Database } from '../../database/index.ts';
import type {
  HistoryLine,
  NewHistoryLine,
} from '../../database/types/EventHistoryTable.ts';

/** A line without the event it is about and the time it was written. */
export type HistoryInput = Omit<
  NewHistoryLine,
  'id' | 'event_id' | 'created_at'
>;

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
