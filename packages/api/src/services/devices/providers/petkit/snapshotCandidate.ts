import {
  PetKitCloudMediaManager,
  type PetKitFeederMediaRecords,
  type PetKitLitterMediaRecord,
  type PetKitMediaCloud,
} from '../../../../lib/petkit/index.ts';
import type {
  LitterVisitRecord,
  PetOutGraphEntry,
} from '../../../../lib/petkit/types/litter.ts';

export interface PetKitSnapshotCandidate {
  imageUrl: string;
  aesKey: string;
}

function litterVisitToMediaRecord(
  record: LitterVisitRecord,
): PetKitLitterMediaRecord {
  return {
    eventId: record.eventId,
    aesKey: record.aesKey,
    preview: record.preview,
    mediaApi: record.mediaApi,
    timestamp: record.timestamp,
    enumEventType: record.enumEventType,
    subContent: record.subContent,
  };
}

function graphEntryToMediaRecord(
  entry: PetOutGraphEntry,
): PetKitLitterMediaRecord {
  return {
    eventId: entry.eventId,
    aesKey: entry.aesKey,
    preview: entry.preview,
    mediaApi: entry.mediaApi,
    timestamp: entry.time,
    enumEventType: entry.enumEventType,
    subContent: entry.subContent,
  };
}

export function pickLatestSnapshotCandidate(
  cloudMedia: readonly PetKitMediaCloud[],
): PetKitSnapshotCandidate | null {
  let best: PetKitMediaCloud | null = null;

  for (const entry of cloudMedia) {
    if (!entry.image || !entry.aesKey) continue;
    if (!best || entry.timestamp > best.timestamp) {
      best = entry;
    }
  }

  if (!best?.image) return null;

  return {
    imageUrl: best.image,
    aesKey: best.aesKey,
  };
}

export function indexLitterSnapshotMedia(options: {
  deviceId: number;
  userId: number;
  deviceType: string;
  visitRecords: LitterVisitRecord[];
  graphEntries: PetOutGraphEntry[];
  subscriptionActive: boolean;
}): PetKitSnapshotCandidate | null {
  const mediaManager = new PetKitCloudMediaManager();
  const records: PetKitLitterMediaRecord[] = [
    ...options.visitRecords.map(litterVisitToMediaRecord),
    ...options.graphEntries.map(graphEntryToMediaRecord),
  ];

  const cloudMedia = mediaManager.indexLitterRecords({
    deviceId: options.deviceId,
    userId: options.userId,
    deviceType: options.deviceType,
    records,
    subscriptionActive: options.subscriptionActive,
  });

  return pickLatestSnapshotCandidate(cloudMedia);
}

export function indexFeederSnapshotMedia(options: {
  deviceId: number;
  userId: number;
  deviceType: string;
  records: PetKitFeederMediaRecords;
  subscriptionActive: boolean;
}): PetKitSnapshotCandidate | null {
  const mediaManager = new PetKitCloudMediaManager();
  const cloudMedia = mediaManager.indexFeederRecords({
    deviceId: options.deviceId,
    userId: options.userId,
    deviceType: options.deviceType,
    records: options.records,
    subscriptionActive: options.subscriptionActive,
  });

  return pickLatestSnapshotCandidate(cloudMedia);
}

export function parsePetKitUserId(userId: string | null | undefined): number {
  if (!userId) return 0;

  const parsed = Number(userId);
  if (!Number.isNaN(parsed)) return parsed;

  const match = userId.match(/\d+/);
  return match ? Number(match[0]) : 0;
}
