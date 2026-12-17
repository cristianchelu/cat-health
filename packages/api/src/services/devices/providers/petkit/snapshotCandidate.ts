import {
  indexFeederMedia,
  indexLitterMedia,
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
  visitRecords: LitterVisitRecord[];
  graphEntries: PetOutGraphEntry[];
}): PetKitSnapshotCandidate | null {
  const records: PetKitLitterMediaRecord[] = [
    ...options.visitRecords.map(litterVisitToMediaRecord),
    ...options.graphEntries.map(graphEntryToMediaRecord),
  ];

  return pickLatestSnapshotCandidate(
    indexLitterMedia({ deviceId: options.deviceId, records }),
  );
}

export function indexFeederSnapshotMedia(options: {
  deviceId: number;
  records: PetKitFeederMediaRecords;
}): PetKitSnapshotCandidate | null {
  return pickLatestSnapshotCandidate(indexFeederMedia(options));
}
