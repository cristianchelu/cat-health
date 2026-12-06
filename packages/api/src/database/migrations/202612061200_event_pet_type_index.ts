import { Kysely, sql } from 'kysely';

/**
 * A pet's events of one kind in time order, so a day's totals and the last
 * time she did each thing are seeks rather than passes over every event. It
 * covers what the presence and weigh-in partial indexes did, so they go.
 */
export async function up(db: Kysely<Record<string, never>>): Promise<void> {
  await sql`
    CREATE INDEX IF NOT EXISTS idx_event_pet_type_timestamp
    ON event (pet_id, type, timestamp)
  `.execute(db);
  await sql`DROP INDEX IF EXISTS idx_event_pet_presence`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_event_pet_weight`.execute(db);
}

export async function down(db: Kysely<Record<string, never>>): Promise<void> {
  await sql`
    CREATE INDEX IF NOT EXISTS idx_event_pet_presence ON event (pet_id, timestamp)
    WHERE type = 'pet_presence'
  `.execute(db);
  await sql`
    CREATE INDEX IF NOT EXISTS idx_event_pet_weight ON event (pet_id, timestamp)
    WHERE type = 'weight_measurement'
  `.execute(db);
  await sql`DROP INDEX IF EXISTS idx_event_pet_type_timestamp`.execute(db);
}
