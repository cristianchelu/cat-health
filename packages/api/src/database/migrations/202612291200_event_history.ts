import { type Kysely, sql } from 'kysely';

const NEW_COLUMNS = {
  action: sql`TEXT NOT NULL DEFAULT 'answer'`,
  target_id: sql`INTEGER`,
  device_id: sql`INTEGER`,
  external_id: sql`TEXT`,
};

/**
 * Turns `event_verdict` into the event's whole history: `action` tells a
 * source's answer from a person's save and from its undo, `target_id` is the
 * line an undo or redo acts on, and `device_id` with `external_id` name the
 * record behind an answer of a second device. Neither id is a foreign key,
 * since setting one to null would change a line.
 *
 * A removed weight becomes the edit it was. Safe to re-run after a partial
 * failure: each step first checks whether it is still to do.
 */
export async function up<DB>(db: Kysely<DB>): Promise<void> {
  await sql`DROP TRIGGER IF EXISTS event_verdict_append_only`.execute(db);
  const old = await sql`
    SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'event_verdict'
  `.execute(db);
  if (old.rows.length > 0) {
    await sql`ALTER TABLE event_verdict RENAME TO event_history`.execute(db);
  }

  const columns = await sql<{ name: string }>`
    SELECT name FROM pragma_table_info('event_history')
  `.execute(db);
  const existing = new Set(columns.rows.map(({ name }) => name));
  for (const [name, definition] of Object.entries(NEW_COLUMNS)) {
    if (existing.has(name)) continue;
    await sql`
      ALTER TABLE event_history ADD COLUMN ${sql.ref(name)} ${definition}
    `.execute(db);
  }

  await sql`
    UPDATE event_history
    SET action = 'edit', result = '{"changes":{"cat_weight":null}}'
    WHERE json_extract(result, '$.cat_weight_removed')
  `.execute(db);

  await sql`DROP INDEX IF EXISTS idx_event_verdict_event`.execute(db);
  await sql`
    CREATE INDEX IF NOT EXISTS idx_event_history_event
    ON event_history (event_id, id)
  `.execute(db);
  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_event_history_external_id
    ON event_history (device_id, external_id)
    WHERE external_id IS NOT NULL
  `.execute(db);
  await sql`
    CREATE TRIGGER IF NOT EXISTS event_history_append_only
    BEFORE UPDATE ON event_history
    BEGIN
      SELECT RAISE(ABORT, 'event_history lines are never changed');
    END
  `.execute(db);
}

// Lossy: only the sources' answers fit the old table.
export async function down<DB>(db: Kysely<DB>): Promise<void> {
  await sql`DROP TRIGGER IF EXISTS event_history_append_only`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_event_history_external_id`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_event_history_event`.execute(db);
  await sql`DELETE FROM event_history WHERE action != 'answer'`.execute(db);
  for (const name of Object.keys(NEW_COLUMNS)) {
    await sql`
      ALTER TABLE event_history DROP COLUMN ${sql.ref(name)}
    `.execute(db);
  }
  await sql`ALTER TABLE event_history RENAME TO event_verdict`.execute(db);
  await sql`
    CREATE INDEX idx_event_verdict_event ON event_verdict (event_id, id)
  `.execute(db);
  await sql`
    CREATE TRIGGER event_verdict_append_only
    BEFORE UPDATE ON event_verdict
    BEGIN
      SELECT RAISE(ABORT, 'event_verdict rows are never changed');
    END
  `.execute(db);
}
