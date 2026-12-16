import { Kysely, sql } from 'kysely';

/**
 * Renames `human_verified` to `human_reviewed` and keeps it only where a person
 * set it. Device connectivity and enablement rows, meals a device reported that
 * no person re-attributed, and the moisture rows derived from meals were
 * flagged by the code that wrote them, so they go to false; a chip read is
 * trusted through `attributed_by` instead. The few rows that stored the integer
 * 0 become the text `'false'` every other row holds.
 */
export async function up<DB>(db: Kysely<DB>): Promise<void> {
  await sql`
    ALTER TABLE event RENAME COLUMN human_verified TO human_reviewed
  `.execute(db);
  await sql`
    UPDATE event SET human_reviewed = 'false'
    WHERE type IN ('device_connectivity', 'device_enablement')
      OR (
        type = 'food_intake'
        AND device_id IS NOT NULL
        AND (attributed_by IS NULL OR attributed_by != 'manual')
      )
      OR (
        type = 'water_intake'
        AND device_id IS NULL
        AND parent_event_id IS NOT NULL
        AND json_extract(data, '$.source') = 'food'
      )
  `.execute(db);
  await sql`
    UPDATE event
    SET human_reviewed = CASE WHEN human_reviewed THEN 'true' ELSE 'false' END
    WHERE typeof(human_reviewed) = 'integer'
  `.execute(db);
}

// Lossy: the rows `up` set to false stay false under the old name.
export async function down<DB>(db: Kysely<DB>): Promise<void> {
  await sql`
    ALTER TABLE event RENAME COLUMN human_reviewed TO human_verified
  `.execute(db);
}
