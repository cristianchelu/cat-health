import type { Kysely } from 'kysely';

import type { Database } from '../../database/index.ts';
import { attributionCandidatesAt } from '../events/petPresence.ts';

/**
 * One pet's latest weight event before `before`: a single seek on
 * `idx_event_pet_type_timestamp`.
 */
function latestWeightQuery(db: Kysely<Database>, petId: number, before: Date) {
  return db
    .selectFrom('event')
    .select(['pet_id', 'data'])
    .where('pet_id', '=', petId)
    .where('type', '=', 'weight_measurement')
    .where('timestamp', '<', before)
    .orderBy('timestamp', 'desc')
    .orderBy('id', 'desc')
    .limit(1);
}

/**
 * Each pet's latest weight strictly before `beforeTimestamp`. One seek per pet
 * on `idx_event_pet_type_timestamp`.
 */
export async function getLatestPetWeightsGrams(
  db: Kysely<Database>,
  beforeTimestamp: Date,
  petIds?: readonly number[],
): Promise<Map<number, number>> {
  const ids =
    petIds ??
    (await db.selectFrom('pet').select('id').execute()).map((pet) => pet.id);

  const rows = await Promise.all(
    ids.map((petId) =>
      latestWeightQuery(db, petId, beforeTimestamp).executeTakeFirst(),
    ),
  );

  const latestWeights = new Map<number, number>();
  for (const row of rows) {
    if (
      row?.pet_id != null &&
      row.data.type === 'weight_measurement' &&
      typeof row.data.weight === 'number'
    ) {
      latestWeights.set(row.pet_id, row.data.weight);
    }
  }
  return latestWeights;
}

/**
 * Each pet's reference weight at `at`, in grams: its latest reading from any
 * source, for the pets `isAttributionCandidate` allows at that moment. The
 * weight every device holds follows the same two rules (`RosterReconciler`), so
 * the server and a device never judge against different pets or values.
 */
export async function referenceWeights(
  db: Kysely<Database>,
  at: Date,
): Promise<Map<number, number>> {
  const petIds = (await db.selectFrom('pet').select('id').execute()).map(
    (pet) => pet.id,
  );
  const [weights, candidates] = await Promise.all([
    getLatestPetWeightsGrams(db, at, petIds),
    attributionCandidatesAt(db, petIds, at),
  ]);
  return new Map([...weights].filter(([petId]) => candidates.has(petId)));
}
