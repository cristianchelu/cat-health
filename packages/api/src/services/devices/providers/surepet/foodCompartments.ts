import { DEFAULT_FOOD_COMPARTMENT_ID, isRecord, SurePetBowlType } from 'shared';

function getNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

function getBowlType(control: unknown): number | undefined {
  if (!isRecord(control)) return undefined;
  const bowls = control.bowls;
  if (!isRecord(bowls)) return undefined;
  return getNumber(bowls.type);
}

/**
 * Maps SurePet device control + hardware bowl index to generic compartment id.
 */
export function resolveSurePetFoodCompartmentId(
  control: unknown,
  bowlIndex: number | undefined,
): string {
  const bowlType = getBowlType(control);
  if (bowlType === SurePetBowlType.TWO_SMALL && bowlIndex != null) {
    return String(bowlIndex);
  }
  return DEFAULT_FOOD_COMPARTMENT_ID;
}

export function shouldIncludeBowlIndexOnProviderData(
  control: unknown,
): boolean {
  return getBowlType(control) === SurePetBowlType.TWO_SMALL;
}
