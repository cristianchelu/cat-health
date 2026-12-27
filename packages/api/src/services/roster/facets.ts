import type { Kysely } from 'kysely';
import type { PetFacetKey } from 'shared';

import type { Database } from '../../database/index.ts';
import type { FacetTypes, FacetValue } from '../devices/control/types.ts';
import { getLatestPetWeightsGrams } from '../pets/referenceWeights.ts';

/**
 * What the app knows about one facet, independent of any device: where the
 * household's value comes from and how two values compare. A device's own
 * rules arrive through `descriptor`.
 */
export interface Facet<K extends PetFacetKey> {
  /** Each pet's value at `at`. A pet with none yet is left out. */
  desired(
    db: Kysely<Database>,
    petIds: readonly number[],
    at: Date,
  ): Promise<ReadonlyMap<number, FacetValue<K>>>;
  /** Whether the device holding `observed` already holds `desired`. */
  same(desired: FacetValue<K>, observed: FacetValue<K>): boolean;
  /**
   * Whether the device may mistake one value for the other. Absent for facets
   * a device matches exactly.
   */
  close?(
    a: FacetValue<K>,
    b: FacetValue<K>,
    descriptor: FacetTypes[K]['descriptor'],
  ): boolean;
}

/** The server and a device can derive one visit's weight a few grams apart. */
const SAME_WEIGHT_G = 10;

export const weightFacet: Facet<'weight'> = {
  desired: (db, petIds, at) => getLatestPetWeightsGrams(db, at, petIds),
  same: (desired, observed) => Math.abs(desired - observed) < SAME_WEIGHT_G,
  // One pet's weight inside the other's match window: a reading near the
  // midpoint can go either way.
  close: (a, b, { match_tolerance }) =>
    Math.abs(a - b) <= match_tolerance * Math.min(a, b),
};
