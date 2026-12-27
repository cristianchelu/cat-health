import type { DeviceRemotePet, GetDeviceRosterResponseDTO } from 'shared';

/**
 * The pets the device may mistake this one for. A link edited but not saved
 * yet has none: the roster still describes the saved one.
 */
export function closePets(
  roster: GetDeviceRosterResponseDTO,
  remote: DeviceRemotePet,
  draftPetId: number | null,
): number[] {
  if (draftPetId === null || draftPetId !== remote.pet_id) return [];
  const close = new Set<number>();
  for (const facet of roster.facets) {
    const entry = facet.entries.find(
      (candidate) => candidate.external_pet_id === remote.external_id,
    );
    for (const petId of entry?.close_to ?? []) close.add(petId);
  }
  return [...close];
}

/** The saved links, by the device's own pet id. */
export function savedLinks(
  remotePets: DeviceRemotePet[],
): Record<string, number | null> {
  return Object.fromEntries(
    remotePets.map((remote) => [remote.external_id, remote.pet_id]),
  );
}

const sameName = (a: string, b: string) =>
  a.trim().localeCompare(b.trim(), undefined, { sensitivity: 'accent' }) === 0;

/**
 * Links to offer a device that has none yet: each of its pets to ours of the
 * same name, each of ours at most once.
 */
export function suggestLinksByName(
  remotePets: DeviceRemotePet[],
  pets: { id: number; name: string }[],
): Record<string, number> {
  if (remotePets.some((remote) => remote.pet_id !== null)) return {};
  const taken = new Set<number>();
  const suggested: Record<string, number> = {};
  for (const remote of remotePets) {
    const pet = pets.find(
      (candidate) =>
        !taken.has(candidate.id) && sameName(candidate.name, remote.name),
    );
    if (!pet) continue;
    taken.add(pet.id);
    suggested[remote.external_id] = pet.id;
  }
  return suggested;
}
