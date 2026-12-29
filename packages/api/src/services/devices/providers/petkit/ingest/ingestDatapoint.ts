import type { Kysely } from 'kysely';

import type { Database } from '../../../../../database/index.ts';
import type { EventData } from '../../../../../domain/events.ts';
import {
  attributionColumns,
  isNonPetCause,
} from '../../../../../domain/eventAttribution.ts';
import { isWhoAnswered } from '../../../../events/personAnswers.ts';
import { recordAnswer } from '../../../../history/changeEvent.ts';
import {
  recordExternalDeviceEvent,
  type RecordExternalDeviceEventInput,
} from '../../../../events/recordDeviceEvent.ts';
import { recordVisitWeight } from '../../../../litterbox/visitWeight.ts';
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
 * whose pet the cloud has since named gets that pet. Where a person already
 * answered who it was, their answer stands and the cloud's is kept beside it.
 */
export async function ingestPetKitRecord<D extends EventData>(
  deps: ProviderDeps,
  event: PetKitRecordEvent<D>,
): Promise<void> {
  const { cat_weight_grams: catWeight, ...record } = event;
  const id = await recordExternalDeviceEvent(deps, record);
  if (id != null) {
    if (catWeight != null && catWeight > 0) {
      await recordVisitWeight(deps.db, record, id, catWeight);
    }
    return;
  }
  if (record.pet_id == null) return;

  await nameStoredRecord(deps.db, record, record.pet_id);
}

async function nameStoredRecord<D extends EventData>(
  db: Kysely<Database>,
  event: PetKitRecordEvent<D>,
  petId: number,
): Promise<void> {
  const stored = await db
    .selectFrom('event_record')
    .select(['id', 'pet_id', 'caused_by', 'attributed_by', 'human_reviewed'])
    .where('device_id', '=', event.deviceId)
    .where('external_id', '=', event.external_id)
    .executeTakeFirst();
  if (!stored) return;
  const isNamed = stored.pet_id !== null || isNonPetCause(stored.caused_by);
  if (isNamed && !isWhoAnswered(stored)) return;

  const who = attributionColumns('pet', petId, event.attributed_by ?? null);
  await recordAnswer(db, stored.id, {
    source: 'device',
    analyzer: 'petkit',
    result: { candidates: [petId], changes: { who } },
  });
}
