import type { Kysely } from 'kysely';
import type { Database } from '../../database/index.ts';
import { parseStoredEventData } from '../../database/types/storedEventData.ts';
import type { WeighIn } from '../nutrition/intakeTargets.ts';

/** A weigh-in and the device that took it; null when no device did. */
export interface DeviceWeighIn extends WeighIn {
  deviceId: number | null;
}

/**
 * Each pet's latest weigh-in at or before `at`, in one statement: a seek per
 * pet on `idx_event_pet_weight`, which the `type` term must match to be used.
 */
export function latestWeighInsQuery(
  db: Kysely<Database>,
  petIds: readonly number[],
  at: Date,
) {
  return db
    .selectFrom('pet')
    .innerJoin('event', (join) =>
      join.on('event.id', '=', (eb) =>
        eb
          .selectFrom('event as candidate')
          .select('candidate.id')
          .whereRef('candidate.pet_id', '=', 'pet.id')
          .where('candidate.type', '=', 'weight_measurement')
          .where('candidate.timestamp', '<=', at)
          .orderBy('candidate.timestamp', 'desc')
          .orderBy('candidate.id', 'desc')
          .limit(1),
      ),
    )
    .select([
      'pet.id as pet_id',
      'event.device_id',
      'event.timestamp',
      'event.data',
    ])
    .where('pet.id', 'in', [...petIds]);
}

/** `latestWeighInsQuery`, read; a pet never weighed has no entry. */
export async function latestWeighIns(
  db: Kysely<Database>,
  petIds: readonly number[],
  at: Date,
): Promise<Map<number, DeviceWeighIn>> {
  const byPet = new Map<number, DeviceWeighIn>();
  if (petIds.length === 0) return byPet;

  const rows = await latestWeighInsQuery(db, petIds, at).execute();
  for (const row of rows) {
    const data = parseStoredEventData(row.data);
    if (data?.type !== 'weight_measurement') continue;
    byPet.set(row.pet_id, {
      at: row.timestamp,
      grams: data.weight,
      deviceId: row.device_id,
    });
  }
  return byPet;
}
