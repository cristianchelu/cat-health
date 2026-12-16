import { downloadAndDecryptPetKitMedia } from '../../../../lib/petkit/index.ts';
import type { PetKitSnapshotCandidate } from './snapshotCandidate.ts';

export function resolvePetKitMediaUrl(
  url: string,
  apiBaseUrl: string | null | undefined,
): string {
  if (/^https?:\/\//i.test(url)) {
    return url;
  }

  if (!apiBaseUrl) {
    return url;
  }

  try {
    return new URL(url, apiBaseUrl).toString();
  } catch {
    return url;
  }
}

export async function getPetKitSnapshotBuffer(
  candidate: PetKitSnapshotCandidate | null,
  apiBaseUrl: string | null | undefined,
): Promise<Buffer | undefined> {
  if (!candidate) return undefined;

  const imageUrl = resolvePetKitMediaUrl(candidate.imageUrl, apiBaseUrl);
  const buffer = await downloadAndDecryptPetKitMedia(
    imageUrl,
    candidate.aesKey,
  );

  return buffer ?? undefined;
}
