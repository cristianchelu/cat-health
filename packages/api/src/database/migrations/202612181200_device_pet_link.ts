import { Kysely, sql } from 'kysely';

/**
 * Links between a device's own pet ids and ours, for providers whose pets
 * belong to one device rather than to the account (`pet_link_scope: 'device'`).
 * They get a table of their own instead of a key in `device.config`, because a
 * config PATCH replaces the whole object and reconnects the device.
 *
 * A remote pet is linked to one pet and a pet to one remote pet per device.
 */
export async function up<DB>(db: Kysely<DB>): Promise<void> {
  await db.schema
    .createTable('device_pet_link')
    .addColumn('device_id', 'integer', (col) =>
      col.notNull().references('device.id').onDelete('cascade'),
    )
    .addColumn('external_pet_id', 'text', (col) => col.notNull())
    .addColumn('pet_id', 'integer', (col) =>
      col.notNull().references('pet.id').onDelete('cascade'),
    )
    .addPrimaryKeyConstraint('device_pet_link_pk', [
      'device_id',
      'external_pet_id',
    ])
    .addUniqueConstraint('device_pet_link_pet_unique', ['device_id', 'pet_id'])
    .execute();
}

export async function down<DB>(db: Kysely<DB>): Promise<void> {
  await sql`DROP TABLE IF EXISTS device_pet_link`.execute(db);
}
