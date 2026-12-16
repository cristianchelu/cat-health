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
