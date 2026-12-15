import { Kysely, sql } from 'kysely';

/**
 * Moves a device event's source key (`data.provider_data.external_key`) and the
 * rest of that object out of `data` into `external_id` and `provider_data`. The
 * unique index makes a second write of one source record a conflict, not a row.
 */
export async function up<DB>(db: Kysely<DB>): Promise<void> {
  await sql`ALTER TABLE event ADD COLUMN external_id TEXT`.execute(db);
  await sql`ALTER TABLE event ADD COLUMN provider_data TEXT`.execute(db);
  await sql`
    UPDATE event SET
      external_id = json_extract(data, '$.provider_data.external_key'),
      provider_data = json_remove(
        json_extract(data, '$.provider_data'),
        '$.external_key'
      ),
      data = json_remove(data, '$.provider_data')
    WHERE json_extract(data, '$.provider_data') IS NOT NULL
  `.execute(db);
  await sql`
    CREATE UNIQUE INDEX idx_event_device_external_id
    ON event (device_id, external_id)
    WHERE external_id IS NOT NULL
  `.execute(db);
}

export async function down<DB>(db: Kysely<DB>): Promise<void> {
  await sql`DROP INDEX IF EXISTS idx_event_device_external_id`.execute(db);
  await sql`
    UPDATE event SET
      data = json_set(
        data,
        '$.provider_data',
        json_set(json(provider_data), '$.external_key', external_id)
      )
    WHERE provider_data IS NOT NULL
  `.execute(db);
  await sql`ALTER TABLE event DROP COLUMN provider_data`.execute(db);
  await sql`ALTER TABLE event DROP COLUMN external_id`.execute(db);
}
