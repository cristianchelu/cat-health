import type { Kysely } from 'kysely';
import { PET_FACT_GROUPS, type GetAccountPublishingResponseDTO } from 'shared';
import type { Database } from '../../database/index.ts';
import { loadReachableDevices } from '../devices/deviceEnablement.ts';
import type { ResolveAt } from '../nutrition/dietaryNeeds.ts';
import { loadPets } from '../pets/loadPets.ts';
import { loadPetStatuses } from '../pets/petStatus.ts';

/**
 * Everything a publishing account could send, before its own selection: each
 * open profile with the groups something can feed, and each reachable device.
 * It reads the same statuses a publisher does, so a form built on it offers
 * exactly what would be published.
 */
export async function loadPublishingCatalog(
  db: Kysely<Database>,
  at: ResolveAt,
): Promise<GetAccountPublishingResponseDTO> {
  const [statuses, devices] = await Promise.all([
    loadPetStatuses(db, at),
    loadReachableDevices(db),
  ]);
  const pets = await loadPets(
    db,
    statuses.map((status) => status.petId),
  );
  const avatarUrls = new Map(pets.map((pet) => [pet.id, pet.avatar_url]));

  return {
    pets: statuses.map((status) => {
      const avatarUrl = avatarUrls.get(status.petId);
      return {
        pet_id: status.petId,
        name: status.name,
        ...(avatarUrl ? { avatar_url: avatarUrl } : {}),
        groups: PET_FACT_GROUPS.map((group) => {
          const source = status.sources[group];
          return {
            group,
            available: source !== null,
            source_device_ids: source?.deviceIds ?? [],
          };
        }),
      };
    }),
    devices: devices.map((device) => ({
      device_id: device.id,
      name: device.name,
      type: device.type,
    })),
  };
}
