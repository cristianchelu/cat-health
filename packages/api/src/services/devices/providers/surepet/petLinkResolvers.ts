import { isRecord } from 'shared';
import type { ProviderPetLink } from 'shared';

export function getLinkTagId(link: ProviderPetLink): number | undefined {
  if (!isRecord(link.metadata)) return undefined;
  const tagId = link.metadata.tag_id;
  return typeof tagId === 'number' && Number.isFinite(tagId)
    ? tagId
    : undefined;
}

export function getLinkRemotePetId(link: ProviderPetLink): number | undefined {
  const id = Number.parseInt(link.external_pet_id, 10);
  return Number.isFinite(id) ? id : undefined;
}
