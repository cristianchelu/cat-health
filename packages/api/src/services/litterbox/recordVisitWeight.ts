import type { Kysely } from 'kysely';

import type { Database } from '../../database/index.ts';
import { attributionColumns } from '../../domain/eventAttribution.ts';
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
    .insertInto('event')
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
