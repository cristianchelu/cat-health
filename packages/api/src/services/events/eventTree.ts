import { sql, type Kysely } from 'kysely';

import type { Database } from '../../database/index.ts';

/** `eventId` and every event below it through `parent_event_id`. */
export async function eventAndDescendantIds(
  trx: Kysely<Database>,
  eventId: number,
): Promise<number[]> {
  const rows = await sql<{ id: number }>`
    WITH RECURSIVE tree(id) AS (
      SELECT ${eventId}
      UNION ALL
      SELECT event.id FROM event JOIN tree ON event.parent_event_id = tree.id
    )
    SELECT id FROM tree
  `.execute(trx);
  return rows.rows.map((row) => row.id);
}
