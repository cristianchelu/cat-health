import { type Kysely, sql } from 'kysely';

/**
 * What each source made of an event, kept beside the event's resolved columns:
 * the server's own analysis, the device's verdict, the recognizer's answer. A
 * row is never changed, so what was said at the time survives a re-analysis
 * and a correction; the trigger enforces it.
 *
 * Identifications the recognizer already made are copied in, so the first
 * weight pass over an old visit weighs them instead of overwriting them.
 *
 * Safe to re-run after a partial failure: everything is `IF NOT EXISTS`, and
 * the copy skips an event that already has a recognizer row.
 */
export async function up<DB>(db: Kysely<DB>): Promise<void> {
  await db.schema
    .createTable('event_verdict')
    .ifNotExists()
    .addColumn('id', 'integer', (col) => col.primaryKey().autoIncrement())
    .addColumn('event_id', 'integer', (col) =>
      col.notNull().references('event.id').onDelete('cascade'),
    )
    .addColumn('source', 'text', (col) => col.notNull())
    .addColumn('analyzer', 'text', (col) => col.notNull())
    .addColumn('created_at', 'text', (col) => col.notNull())
    .addColumn('result', 'jsonb', (col) => col.notNull())
    .addColumn('inputs', 'jsonb')
    .execute();

  await db.schema
    .createIndex('idx_event_verdict_event')
    .ifNotExists()
    .on('event_verdict')
    .columns(['event_id', 'id'])
    .execute();

  await sql`
    CREATE TRIGGER IF NOT EXISTS event_verdict_append_only
    BEFORE UPDATE ON event_verdict
    BEGIN
      SELECT RAISE(ABORT, 'event_verdict rows are never changed');
    END
  `.execute(db);

  await sql`
    INSERT INTO event_verdict (event_id, source, analyzer, created_at, result)
    SELECT id, 'recognizer', 'legacy', COALESCE(recorded_at, timestamp),
      CASE
        WHEN pet_id IS NOT NULL THEN json_object('candidates', json_array(pet_id))
        ELSE json_object('candidates', json_array(), 'caused_by', caused_by)
      END
    FROM event
    WHERE attributed_by = 'recognizer'
      AND (pet_id IS NOT NULL OR caused_by NOT IN ('pet', 'unknown'))
      AND NOT EXISTS (
        SELECT 1 FROM event_verdict
        WHERE event_verdict.event_id = event.id
          AND event_verdict.source = 'recognizer'
      )
  `.execute(db);
}

export async function down<DB>(db: Kysely<DB>): Promise<void> {
  await sql`DROP TABLE IF EXISTS event_verdict`.execute(db);
}
