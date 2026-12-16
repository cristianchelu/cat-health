import type { FeederEatRecord } from '../../../../../lib/petkit/types/feeder.ts';
import type {
  PetOutGraphEntry,
  LitterVisitRecord,
} from '../../../../../lib/petkit/types/litter.ts';
import type { ActivitySession } from '../ActivityBridge.ts';
import {
  resolvePetId,
  type ResolvedPet,
  type ResolvePetIdResult,
} from './resolvePetId.ts';
import type { PetKitAccountConfig } from 'shared';

function toEpochSeconds(value: Date): number {
  return Math.floor(value.getTime() / 1000);
}

/**
 * Whether a litter record (graph entry or visit record) belongs to the given
 * activity session: it started within the session-start window and did not end
 * before the session began.
 */
export function isOpenLitterRecord(
  entry: PetOutGraphEntry | LitterVisitRecord,
  session: ActivitySession,
): boolean {
  const timeIn = entry.content?.timeIn;
  const timeOut = entry.content?.timeOut;
  if (timeIn == null) return false;

  const sessionStart = toEpochSeconds(session.startedAt);
  const withinStartWindow = Math.abs(timeIn - sessionStart) <= 120;
  if (!withinStartWindow) return false;

  return timeOut == null || timeOut >= sessionStart;
}

/** Whether a feed record belongs to the given activity session. */
export function isOpenFeedRecord(
  record: FeederEatRecord,
  session: ActivitySession,
): boolean {
  if (record.eatStartTime == null) return false;

  const sessionStart = toEpochSeconds(session.startedAt);
  const withinStartWindow = Math.abs(record.eatStartTime - sessionStart) <= 120;
  if (!withinStartWindow) return false;

  return record.eatEndTime == null || record.eatEndTime >= sessionStart;
}

export function findOpenLitterGraphEntry(
  entries: PetOutGraphEntry[],
  session: ActivitySession,
): PetOutGraphEntry | null {
  for (const entry of entries) {
    if (isOpenLitterRecord(entry, session)) {
      return entry;
    }
  }
  return null;
}

export function findOpenFeedRecord(
  records: FeederEatRecord[],
  session: ActivitySession,
): FeederEatRecord | null {
  for (const record of records) {
    if (isOpenFeedRecord(record, session)) {
      return record;
    }
  }
  return null;
}

/** The pet of a device's open session, once its record names one, and how it was found. */
export function resolveSessionPet(options: {
  config: PetKitAccountConfig;
  session: ActivitySession;
  graphEntry?: PetOutGraphEntry | null;
  feedRecord?: FeederEatRecord | null;
  localPetWeights?: ReadonlyMap<number, number>;
}): ResolvedPet | null {
  const { config, session, graphEntry, feedRecord, localPetWeights } = options;

  if (session.resolvedPet) return session.resolvedPet;

  const resolved = sessionRecordPet({
    config,
    session,
    graphEntry,
    feedRecord,
    localPetWeights,
  });
  if (resolved.petId == null || resolved.identification === undefined) {
    return null;
  }
  return { petId: resolved.petId, identification: resolved.identification };
}

function sessionRecordPet(options: {
  config: PetKitAccountConfig;
  session: ActivitySession;
  graphEntry?: PetOutGraphEntry | null;
  feedRecord?: FeederEatRecord | null;
  localPetWeights?: ReadonlyMap<number, number>;
}): ResolvePetIdResult {
  const { config, session, graphEntry, feedRecord, localPetWeights } = options;
  if (session.kind === 'litter' && graphEntry) {
    return resolvePetId({
      config,
      identity: {
        cloudPetId: graphEntry.petId,
        cloudPetName: graphEntry.petName,
        petWeightGrams: graphEntry.content?.petWeight ?? null,
      },
      localPetWeights,
    });
  }
  if (session.kind === 'feeder' && feedRecord) {
    return resolvePetId({
      config,
      identity: {
        cloudPetId: feedRecord.petId,
        cloudPetName: null,
        petWeightGrams: null,
      },
      localPetWeights,
    });
  }
  return { petId: null, identification: undefined };
}

export function isCompletedLitterRecord(
  record: LitterVisitRecord | PetOutGraphEntry,
): boolean {
  return record.content?.timeIn != null && record.content?.timeOut != null;
}

export function isCompletedFeedRecord(record: FeederEatRecord): boolean {
  return record.eatStartTime != null && record.eatEndTime != null;
}
