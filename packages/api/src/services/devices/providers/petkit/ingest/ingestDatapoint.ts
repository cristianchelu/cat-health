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
export type PetKitRecordEvent<D extends EventData> =
  RecordExternalDeviceEventInput<D>;

/**
 * Stores a PetKit record once per device and key. A record already stored
 * whose pet the cloud has since named gets that pet, unless a person has
 * reviewed the event, chosen its pet, or settled it as not a pet's.
 */
export async function ingestPetKitRecord<D extends EventData>(
  deps: ProviderDeps,
  event: PetKitRecordEvent<D>,
): Promise<void> {
  const id = await recordExternalDeviceEvent(deps, event);
  if (id != null || event.pet_id == null) return;

  await nameStoredRecord(deps.db, event, event.pet_id);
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
    .where('human_verified', '=', false)
    .where((eb) =>
      eb.or([
        eb('attributed_by', 'is', null),
        eb('attributed_by', '!=', 'manual'),
      ]),
    )
    .execute();
}
