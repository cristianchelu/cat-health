/**
 * How far a cat's weight at one visit can be from its last: 99 % of the visits
 * of the two cats this was measured on fall within 140 to 170 g. A cloud that
 * matches by weight (PetKit) draws its line at 150 g too.
 */
const TOO_CLOSE_TO_CALL_G = 150;

/**
 * The pets a reading could belong to: the one a match chose, then any other
 * the reading fits nearly as well, nearest first.
 */
export function petsTooCloseToCall(
  weights: ReadonlyMap<number, number>,
  chosenPetId: number,
  grams: number,
): number[] {
  const chosenWeight = weights.get(chosenPetId);
  if (chosenWeight === undefined) return [chosenPetId];
  const reach = Math.abs(chosenWeight - grams) + TOO_CLOSE_TO_CALL_G;
  const rivals = [...weights]
    .filter(([petId]) => petId !== chosenPetId)
    .map(([petId, weight]) => ({ petId, off: Math.abs(weight - grams) }))
    .filter(({ off }) => off <= reach)
    .sort((a, b) => a.off - b.off);
  return [chosenPetId, ...rivals.map(({ petId }) => petId)];
}
