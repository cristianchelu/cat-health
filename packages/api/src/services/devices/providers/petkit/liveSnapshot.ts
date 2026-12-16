import { getPetKitSnapshotBuffer } from './cameraSnapshot.ts';
import type { PetKitSnapshotCandidate } from './snapshotCandidate.ts';

export type PetKitLiveFrameGrabber = (
  deviceId: number,
) => Promise<Buffer | null>;

/** Prefers a live JPEG when the grabber returns one, else the decrypted cloud preview. */
export async function getPetKitSnapshotBufferWithLiveFallback(options: {
  deviceId: number;
  candidate: PetKitSnapshotCandidate | null;
  apiBaseUrl: string | null;
  grabLiveFrame?: PetKitLiveFrameGrabber | null;
}): Promise<Buffer | undefined> {
  if (options.grabLiveFrame) {
    try {
      const live = await options.grabLiveFrame(options.deviceId);
      if (live) return live;
    } catch {
      // Fall through to cloud candidate.
    }
  }

  return getPetKitSnapshotBuffer(options.candidate, options.apiBaseUrl);
}
