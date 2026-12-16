import type { ProviderPetLink } from 'shared';

/**
 * Map a cloud provider pet id to a local pet via account `pet_links`.
 * Shared by cloud providers (SurePet, PetKit, …).
 */
export function resolveLocalPetIdFromLinks(
  links: ProviderPetLink[] | undefined,
  externalPetId: string | number | null | undefined,
): number | null {
  if (externalPetId == null || !links?.length) return null;

  const externalId = String(externalPetId);
  const exact = links.find((link) => link.external_pet_id === externalId);
  if (exact) return exact.pet_id;

  const numericId = Number.parseInt(externalId, 10);
  if (!Number.isFinite(numericId)) return null;

  const byNumeric = links.find(
    (link) => Number.parseInt(link.external_pet_id, 10) === numericId,
  );
  return byNumeric?.pet_id ?? null;
}
