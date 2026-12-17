// Ported from pypetkitapi/media.py (DownloadDecryptMedia)

import { decryptPetKitData } from './decrypt.ts';

export type PetKitMediaFetch = typeof fetch;

const DEFAULT_MEDIA_FETCH_TIMEOUT_MS = 30_000;

/** The decrypted file, or null when the download fails or cannot be decrypted. */
export async function downloadAndDecryptPetKitMedia(
  url: string,
  aesKey: string,
  fetchImpl: PetKitMediaFetch = fetch,
  timeoutMs: number = DEFAULT_MEDIA_FETCH_TIMEOUT_MS,
): Promise<Buffer | null> {
  const response = await fetchImpl(url, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    return null;
  }

  const encryptedData = Buffer.from(await response.arrayBuffer());
  try {
    return decryptPetKitData(encryptedData, aesKey);
  } catch {
    return null;
  }
}
