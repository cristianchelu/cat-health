import type { FeederEatRecord } from '../../../../../lib/petkit/types/feeder.ts';
import type {
  PetOutGraphEntry,
  LitterVisitRecord,
} from '../../../../../lib/petkit/types/litter.ts';
import type { ActivitySession } from '../ActivityBridge.ts';
import { toEpochSeconds } from '../epochTime.ts';
import {
  resolvePetId,
  type ResolvedPet,
  type ResolvePetIdResult,
} from './resolvePetId.ts';
import type { PetKitAccountConfig } from 'shared';

/** How far a record's start may sit from its session's start. */
const SESSION_START_WINDOW_SECONDS = 120;

/**
 * Whether a record that started and ended at these times belongs to the given
 * activity session: it started within the session-start window and did not end
 * before the session began.
 */
function belongsToSession(
  startSeconds: number | null | undefined,
  endSeconds: number | null | undefined,
  session: ActivitySession,
): boolean {
  if (startSeconds == null) return false;

  const sessionStart = toEpochSeconds(session.startedAt);
  if (Math.abs(startSeconds - sessionStart) > SESSION_START_WINDOW_SECONDS) {
    return false;
  }

  return endSeconds == null || endSeconds >= sessionStart;
}

/** Whether a litter record (graph entry or visit record) belongs to the given activity session. */
export function isOpenLitterRecord(
  entry: PetOutGraphEntry | LitterVisitRecord,
  session: ActivitySession,
): boolean {
  return belongsToSession(
    entry.content?.timeIn,
    entry.content?.timeOut,
    session,
  );
}

/** Whether a feed record belongs to the given activity session. */
export function isOpenFeedRecord(
  record: FeederEatRecord,
  session: ActivitySession,
): boolean {
  return belongsToSession(record.eatStartTime, record.eatEndTime, session);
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
