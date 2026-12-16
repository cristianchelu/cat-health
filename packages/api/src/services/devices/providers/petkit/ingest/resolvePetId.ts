import type { EventAttributionSourceDTO, PetKitAccountConfig } from 'shared';
import { resolveLocalPetIdFromLinks } from '../../../petLinkResolution.ts';

export interface PetKitPetIdentity {
  cloudPetId: string | null;
  cloudPetName: string | null;
  petWeightGrams: number | null;
}

/** How a PetKit record's pet was found: the cloud's own pick, or a weight match. */
type PetKitIdentification = 'cloud' | 'weight';

export interface ResolvePetIdResult {
  petId: number | null;
  identification: PetKitIdentification | undefined;
}

const DEFAULT_WEIGHT_TOLERANCE_GRAMS = 150;

export function resolvePetId(options: {
  config: PetKitAccountConfig;
  identity: PetKitPetIdentity;
  sessionPetId?: number | null;
  localPetWeights?: ReadonlyMap<number, number>;
  weightToleranceGrams?: number;
}): ResolvePetIdResult {
  const {
    config,
    identity,
    sessionPetId,
    localPetWeights,
    weightToleranceGrams = DEFAULT_WEIGHT_TOLERANCE_GRAMS,
  } = options;

  if (sessionPetId != null) {
    return { petId: sessionPetId, identification: 'cloud' };
  }

  const linkedPetId = resolveLocalPetIdFromLinks(
    config.pet_links,
    identity.cloudPetId,
  );
  if (linkedPetId != null) {
    return { petId: linkedPetId, identification: 'cloud' };
  }

  if (
    identity.petWeightGrams != null &&
    localPetWeights &&
    localPetWeights.size > 0
  ) {
    const matches: number[] = [];
    for (const [petId, weightGrams] of localPetWeights) {
      if (
        Math.abs(weightGrams - identity.petWeightGrams) <= weightToleranceGrams
      ) {
        matches.push(petId);
      }
    }

    const [onlyMatch] = matches;
    if (matches.length === 1 && onlyMatch != null) {
      return { petId: onlyMatch, identification: 'weight' };
    }
  }

  return { petId: null, identification: undefined };
}

/**
 * The event's `attributed_by` for a PetKit identification. The cloud's own
 * pick comes from the device's camera and scale, so it counts as a recognizer.
 */
export const PETKIT_ATTRIBUTION_SOURCE: Record<
  PetKitIdentification,
  EventAttributionSourceDTO
> = {
  cloud: 'recognizer',
  weight: 'weight',
};
