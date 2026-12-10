import { Kysely, sql } from 'kysely';

/**
 * A device's events in time order, carrying the columns the events list
 * filters on besides type, so counting a device's page total reads the index
 * alone instead of every event row and its sensor blob.
 */
export async function up(db: Kysely<Record<string, never>>): Promise<void> {
  await sql`DROP INDEX IF EXISTS idx_event_device_timestamp`.execute(db);
  await sql`
    CREATE INDEX idx_event_device_timestamp
    ON event (device_id, timestamp, parent_event_id, human_verified, pet_id)
  `.execute(db);
}

export async function down(db: Kysely<Record<string, never>>): Promise<void> {
  await sql`DROP INDEX IF EXISTS idx_event_device_timestamp`.execute(db);
  await sql`
    CREATE INDEX idx_event_device_timestamp ON event (device_id, timestamp)
  `.execute(db);
}
