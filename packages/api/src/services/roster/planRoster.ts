import type { PetFacetKey, RosterHoldReason } from 'shared';

import type { FacetValue, FacetView } from '../devices/control/types.ts';
import type { Facet } from './facets.ts';

/** One linked remote pet: the device's id for it, and ours. */
export interface RosterLink {
  externalPetId: string;
  petId: number;
}

/** What one facet's reconcile does for one link. */
export type FacetPlan<K extends PetFacetKey> = RosterLink & {
  /** What the device should hold; null for nothing. */
  desired: FacetValue<K> | null;
  /** Absent when the device cannot report what it holds. */
  observed?: FacetValue<K> | null;
  closeTo: number[];
} & (
    | { op: 'in_sync' | 'set' | 'clear' }
    | { op: 'hold'; reason: RosterHoldReason }
  );

export interface PlanFacetInput<K extends PetFacetKey> {
  facet: Facet<K>;
  view: FacetView<K>;
  remotePets: readonly string[];
  links: readonly RosterLink[];
  /** The pets the device should hold a value for. The rest are cleared. */
  members: ReadonlySet<number>;
  desired: ReadonlyMap<number, FacetValue<K>>;
}

/**
 * Compare what the record says each linked pet's value is with what the device
 * holds, and decide per link. Pure: nothing here reads a device or the
 * database, and nothing is written.
 */
export function planFacet<K extends PetFacetKey>({
  facet,
  view,
  remotePets,
  links,
  members,
  desired,
}: PlanFacetInput<K>): FacetPlan<K>[] {
  const { descriptor, observed } = view;
  const held = (petId: number) =>
    members.has(petId) ? desired.get(petId) : undefined;

  return links.map((link): FacetPlan<K> => {
    const value = held(link.petId);
    const closeTo =
      value === undefined || !facet.close
        ? []
        : links
            .filter((other) => other.petId !== link.petId)
            .filter((other) => {
              const otherValue = held(other.petId);
              return (
                otherValue !== undefined &&
                facet.close?.(value, otherValue, descriptor)
              );
            })
            .map((other) => other.petId);
    const base = {
      ...link,
      desired: value ?? null,
      closeTo,
      ...(observed
        ? { observed: observed.get(link.externalPetId) ?? null }
        : {}),
    };

    if (!remotePets.includes(link.externalPetId)) {
      return { ...base, op: 'hold', reason: 'not_on_device' };
    }
    if (!members.has(link.petId)) {
      return { ...base, op: base.observed === null ? 'in_sync' : 'clear' };
    }
    if (value === undefined) {
      return { ...base, op: 'hold', reason: 'no_reading' };
    }
    if (!facet.storable(value, descriptor)) {
      return { ...base, op: 'hold', reason: 'out_of_range' };
    }
    const current = base.observed;
    const inSync =
      current !== undefined &&
      current !== null &&
      facet.same(value, current, descriptor);
    return { ...base, op: inSync ? 'in_sync' : 'set' };
  });
}
