import type { Kysely } from 'kysely';

import type { Database } from '../../database/index.ts';
import type { EventChanges } from '../../database/types/EventHistoryTable.ts';
import type { Event } from '../../database/types/EventTable.ts';
import {
  attributionColumns,
  type EventAttributionColumns,
} from '../../domain/eventAttribution.ts';
import type { RecordDeviceEventInput } from '../events/recordDeviceEvent.ts';

/** The stored visit a weight was measured during. */
export type WeighedVisit = Pick<
  RecordDeviceEventInput,
  'pet_id' | 'attributed_by'
> & { deviceId: number | null; timestamp: Date };

/**
 * The cat's weight as a measurement under its visit, so it reaches the pet's
 * weight history. It takes the visit's pet, and `nameVisitWeight` names
 * it when the visit's pet is settled later.
 */
export async function recordVisitWeight(
  db: Kysely<Database>,
  visit: WeighedVisit,
  visitId: number,
  grams: number,
): Promise<void> {
  const petId = visit.pet_id ?? null;
  await db
    .insertInto('event_record')
    .values({
      parent_event_id: visitId,
      ...attributionColumns(
        petId !== null ? 'pet' : 'unknown',
        petId,
        petId !== null ? (visit.attributed_by ?? null) : null,
      ),
      device_id: visit.deviceId,
      timestamp: visit.timestamp,
      recorded_at: new Date(),
      data: { type: 'weight_measurement', weight: Math.round(grams) },
      raw_data: null,
      human_reviewed: false,
    })
    .execute();
}

/**
 * Whether an event is the weight of a litterbox visit. It is part of the visit,
 * so it is read, changed and undone there and never by itself.
 */
export async function isVisitWeight(
  db: Kysely<Database>,
  event: Pick<Event, 'data' | 'parent_event_id'>,
): Promise<boolean> {
  if (event.data.type !== 'weight_measurement') return false;
  if (event.parent_event_id === null) return false;
  const parent = await db
    .selectFrom('event')
    .select('type')
    .where('id', '=', event.parent_event_id)
    .executeTakeFirst();
  return parent?.type === 'litterbox_use';
}

/** The weight measured during a visit, when it has one; a deleted visit keeps its own. */
export function findVisitWeight(
  db: Kysely<Database>,
  visitId: number,
): Promise<Event | undefined> {
  return db
    .selectFrom('event_record')
    .selectAll()
    .where('parent_event_id', '=', visitId)
    .where('type', '=', 'weight_measurement')
    .orderBy('id')
    .executeTakeFirst();
}

/** Gives a stored visit this weight in place of the one it had; null leaves it none. */
export async function setVisitWeight(
  db: Kysely<Database>,
  visit: Event,
  weight: NonNullable<EventChanges['cat_weight']> | null,
): Promise<void> {
  const existing = await findVisitWeight(db, visit.id);
  if (weight === null) {
    if (existing) {
      await db
        .deleteFrom('event_record')
        .where('id', '=', existing.id)
        .execute();
    }
    return;
  }

  const columns = {
    pet_id: visit.pet_id,
    caused_by: visit.caused_by,
    attributed_by: visit.attributed_by,
    data: { type: 'weight_measurement' as const, weight: weight.grams },
    human_reviewed: weight.reviewed,
  };
  if (existing) {
    await db
      .updateTable('event_record')
      .set(columns)
      .where('id', '=', existing.id)
      .execute();
    return;
  }
  await db
    .insertInto('event_record')
    .values({
      ...columns,
      parent_event_id: visit.id,
      device_id: visit.device_id,
      timestamp: visit.timestamp,
      timestamp_precision: visit.timestamp_precision,
      recorded_at: new Date(),
      raw_data: null,
      deleted_at: visit.deleted_at,
    })
    .execute();
}

/** The weight measured during a visit is its cat's, so it goes where the visit goes. */
export async function nameVisitWeight(
  db: Kysely<Database>,
  visitId: number,
  attribution: EventAttributionColumns,
): Promise<void> {
  await db
    .updateTable('event_record')
    .set(attribution)
    .where('parent_event_id', '=', visitId)
    .where('type', '=', 'weight_measurement')
    .execute();
}
