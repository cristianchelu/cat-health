import type { Kysely } from 'kysely';
import type { PetFacetKey } from 'shared';

import type { Database } from '../../database/index.ts';
import type { FacetTypes, FacetValue } from '../devices/control/types.ts';
import { referenceWeights } from '../pets/referenceWeights.ts';

/**
 * What the app knows about one facet, independent of any device: where the
 * household's value comes from and how two values compare. A device's own
 * rules (its range, its resolution) arrive through `descriptor`.
 */
export interface Facet<K extends PetFacetKey> {
  key: K;
  /** Each pet's value at `at`. A pet with none yet is left out. */
  desired(
    db: Kysely<Database>,
    at: Date,
  ): Promise<ReadonlyMap<number, FacetValue<K>>>;
  /** Whether the device holding `observed` already holds `desired`. */
  same(
    desired: FacetValue<K>,
    observed: FacetValue<K>,
    descriptor: FacetTypes[K]['descriptor'],
  ): boolean;
  storable(
    value: FacetValue<K>,
    descriptor: FacetTypes[K]['descriptor'],
  ): boolean;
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

export const weightFacet: Facet<'weight'> = {
  key: 'weight',
  desired: referenceWeights,
  // Below the device's resolution the two are the same stored value; the
  // server and the device can also derive one visit's weight a few grams apart.
  same: (desired, observed, { resolution_g }) =>
    Math.abs(desired - observed) < resolution_g,
  storable: (value, { min_g, max_g }) => value >= min_g && value <= max_g,
  // One pet's weight inside the other's match window: a reading near the
  // midpoint can go either way.
  close: (a, b, { match_tolerance }) =>
    Math.abs(a - b) <= match_tolerance * Math.min(a, b),
};
