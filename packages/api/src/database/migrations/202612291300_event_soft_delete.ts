import { type Kysely, sql } from 'kysely';

/**
 * Lets an event be deleted without losing it. The table becomes `event_record`
 * and `event` a view of the rows that are not deleted, so a read skips deleted
 * events unless it names the table, and a write to the view fails.
 *
 * Both indexes the events list reads by carry `deleted_at` last, which keeps
 * the view's filter inside the index.
 *
 * Safe to re-run after a partial failure: the renaming and the column first
 * check whether they are still to do.
 */
export async function up<DB>(db: Kysely<DB>): Promise<void> {
  const table = await sql`
    SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'event'
  `.execute(db);
  if (table.rows.length > 0) {
    await sql`ALTER TABLE event RENAME TO event_record`.execute(db);
  }
  const column = await sql`
    SELECT 1 FROM pragma_table_info('event_record') WHERE name = 'deleted_at'
  `.execute(db);
  if (column.rows.length === 0) {
    await sql`ALTER TABLE event_record ADD COLUMN deleted_at TEXT`.execute(db);
  }

  await sql`DROP INDEX IF EXISTS idx_event_parent`.execute(db);
  await sql`
    CREATE INDEX idx_event_parent
    ON event_record (parent_event_id, timestamp, pet_id, deleted_at)
  `.execute(db);
  await sql`DROP INDEX IF EXISTS idx_event_device_timestamp`.execute(db);
  await sql`
    CREATE INDEX idx_event_device_timestamp
    ON event_record (
      device_id, timestamp, parent_event_id, human_reviewed, pet_id, deleted_at
    )
  `.execute(db);
  await sql`
    CREATE VIEW IF NOT EXISTS event AS
    SELECT * FROM event_record WHERE deleted_at IS NULL
  `.execute(db);
}

// Lossy: the old table has no place for a deleted event, so those go for good.
export async function down<DB>(db: Kysely<DB>): Promise<void> {
  await sql`DROP VIEW IF EXISTS event`.execute(db);
  await sql`DELETE FROM event_record WHERE deleted_at IS NOT NULL`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_event_parent`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_event_device_timestamp`.execute(db);
  await sql`ALTER TABLE event_record DROP COLUMN deleted_at`.execute(db);
  await sql`ALTER TABLE event_record RENAME TO event`.execute(db);
  await sql`
    CREATE INDEX idx_event_parent ON event (parent_event_id, timestamp, pet_id)
  `.execute(db);
  await sql`
    CREATE INDEX idx_event_device_timestamp
    ON event (device_id, timestamp, parent_event_id, human_reviewed, pet_id)
  `.execute(db);
}
