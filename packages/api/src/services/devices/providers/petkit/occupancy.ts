export function resolvePetInTime(state: {
  petInTime?: number | null;
  workState?: { petInTime?: number | null } | null;
}): number | null {
  const top = state.petInTime ?? null;
  const nested = state.workState?.petInTime ?? null;
  if (top != null && top > 0) return top;
  if (nested != null && nested > 0) return nested;
  return top ?? nested;
}

/** A PetKit live-state flag (`eating`, `feeding`) is set when above zero. */
function isSet(flag: number | null | undefined): boolean {
  return flag != null && flag > 0;
}

/** A pet is in the litter box: the box has a time it went in. */
export const isPetInBox = (petInTime: number | null | undefined): boolean =>
  isSet(petInTime);

/** A pet is eating at the feeder. */
export const isPetEating = (eating: number | null | undefined): boolean =>
  isSet(eating);

/** The feeder's motor is putting food out. */
export const isDispensing = (feeding: number | null | undefined): boolean =>
  isSet(feeding);
