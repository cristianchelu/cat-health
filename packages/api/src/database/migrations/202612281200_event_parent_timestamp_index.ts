import { type Kysely, sql } from 'kysely';

/**
 * Lists of top-level events over a time window. The parent alone selects nearly
 * the whole table, so each list read and sorted every event; with the time next
 * to it a day is one index range.
 */
export async function up<DB>(db: Kysely<DB>): Promise<void> {
  await sql`DROP INDEX IF EXISTS idx_event_parent`.execute(db);
  await sql`
    CREATE INDEX idx_event_parent
    ON event (parent_event_id, timestamp, pet_id)
  `.execute(db);
}

export async function down<DB>(db: Kysely<DB>): Promise<void> {
  await sql`DROP INDEX IF EXISTS idx_event_parent`.execute(db);
  await sql`CREATE INDEX idx_event_parent ON event (parent_event_id)`.execute(
    db,
  );
}
