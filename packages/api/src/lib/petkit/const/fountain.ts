/** PetKit water-fountain family literals (cloud `deviceType`). */
export const WATER_FOUNTAIN_TYPES = [
  'w4',
  'w4x',
  'w5',
  'w5c',
  'w5n',
  'ctw2',
  'ctw3',
  'w7h',
] as const;

export function isWaterFountainType(deviceType: string): boolean {
  return WATER_FOUNTAIN_TYPES.some((type) => type === deviceType.toLowerCase());
}
