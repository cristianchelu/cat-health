import type { Kysely } from 'kysely';

import type { Database } from '../../../../../database/index.ts';
import type { EventData } from '../../../../../domain/events.ts';
import { attributionColumns } from '../../../../../domain/eventAttribution.ts';
import {
  recordExternalDeviceEvent,
  type RecordExternalDeviceEventInput,
} from '../../../../events/recordDeviceEvent.ts';
import type { ProviderDeps } from '../../../types.ts';

/** A PetKit record as the event it becomes, with the identity it is stored under. */
export interface PetKitRecordEvent<
  D extends EventData,
> extends RecordExternalDeviceEventInput<D> {
  /** When the record happened, by the device; every PetKit record says. */
  timestamp: Date;
  /** The cat's weight the box measured during the visit, in grams. */
  cat_weight_grams?: number;
}

/**
 * Stores a PetKit record once per device and key. A record already stored
 * whose pet the cloud has since named gets that pet, unless a person has
 * reviewed the event, chosen its pet, or settled it as not a pet's.
 */
export async function ingestPetKitRecord<D extends EventData>(
  deps: ProviderDeps,
  event: PetKitRecordEvent<D>,
): Promise<void> {
  const { cat_weight_grams: catWeight, ...record } = event;
  const id = await recordExternalDeviceEvent(deps, record);
  if (id != null) {
    if (catWeight != null && catWeight > 0) {
      await recordCatWeight(deps.db, record, id, catWeight);
    }
    return;
  }
  if (record.pet_id == null) return;

  await nameStoredRecord(deps.db, record, record.pet_id);
}

/**
 * The cat's weight as a measurement under its visit, as the ESPHome box
 * records it, so it reaches the pet's weight history. It takes the visit's
 * pet, and is named with the visit when the cloud names a pet later.
 */
async function recordCatWeight(
  db: Kysely<Database>,
  visit: Omit<PetKitRecordEvent<EventData>, 'cat_weight_grams'>,
  visitId: number,
  grams: number,
): Promise<void> {
  const petId = visit.pet_id ?? null;
  await db
    .insertInto('event')
    .values({
      parent_event_id: visitId,
      ...attributionColumns(
        petId != null ? 'pet' : 'unknown',
        petId,
        visit.attributed_by ?? null,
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

async function nameStoredRecord<D extends EventData>(
  db: Kysely<Database>,
  event: PetKitRecordEvent<D>,
  petId: number,
): Promise<void> {
  const columns = attributionColumns('pet', petId, event.attributed_by ?? null);
  const stored = db
    .selectFrom('event')
    .select('id')
    .where('device_id', '=', event.deviceId)
    .where('external_id', '=', event.external_id);

  await db
    .updateTable('event')
    .set(columns)
    .where((eb) =>
      eb.or([eb('id', 'in', stored), eb('parent_event_id', 'in', stored)]),
    )
    .where('pet_id', 'is', null)
    .where('caused_by', 'in', ['pet', 'unknown'])
    .where('human_reviewed', '=', false)
    .where((eb) =>
      eb.or([
        eb('attributed_by', 'is', null),
        eb('attributed_by', '!=', 'manual'),
      ]),
    )
    .execute();
}
