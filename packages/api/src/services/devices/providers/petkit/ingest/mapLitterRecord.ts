import type { PetKitAccountConfig } from 'shared';
import type { LitterboxUseEventData } from '../../../../../domain/events.ts';
import type {
  LitterVisitRecord,
  PetOutGraphEntry,
} from '../../../../../lib/petkit/types/litter.ts';
import { litterExternalId } from './externalId.ts';
import type { PetKitRecordEvent } from './ingestDatapoint.ts';
import {
  PETKIT_ATTRIBUTION_SOURCE,
  resolvePetId,
  type ResolvedPet,
} from './resolvePetId.ts';

/** A litter record, tagged by the cloud list it came from. */
type LitterRecord =
  | { list: 'visit'; record: LitterVisitRecord }
  | { list: 'graph'; record: PetOutGraphEntry };

/** The time each list files a record under, when it has no times of its own. */
function fallbackSeconds(source: LitterRecord): number | null {
  if (source.list === 'graph') return source.record.time;
  return source.record.timestamp;
}

function resolveLitterDurationSeconds(
  duration: number | null,
  timeIn: number | null,
  timeOut: number | null,
): number {
  if (duration != null && duration > 0) return duration;
  if (timeIn != null && timeOut != null && timeOut >= timeIn) {
    return timeOut - timeIn;
  }
  return 0;
}

function resolveLitterTimestamp(
  timeOut: number | null,
  timeIn: number | null,
  fallbackSeconds: number | null,
): Date {
  const seconds = timeOut ?? timeIn ?? fallbackSeconds ?? 0;
  return new Date(seconds > 1_000_000_000_000 ? seconds : seconds * 1000);
}

function mapLitterDatapointToEvent(options: {
  source: LitterRecord;
  localDeviceId: number;
  accountConfig: PetKitAccountConfig;
  sessionPet?: ResolvedPet | null;
  localPetWeights?: ReadonlyMap<number, number>;
}): PetKitRecordEvent<LitterboxUseEventData> | null {
  const { source, localDeviceId, accountConfig, sessionPet, localPetWeights } =
    options;
  const { record } = source;

  const timeIn = record.content?.timeIn ?? null;
  const timeOut = record.content?.timeOut ?? null;
  if (timeIn == null || timeOut == null) return null;

  const { petId, identification } = resolvePetId({
    config: accountConfig,
    identity: {
      cloudPetId: record.petId,
      cloudPetName: record.petName,
      petWeightGrams: record.content?.petWeight ?? null,
    },
    sessionPet,
    localPetWeights,
  });

  return {
    pet_id: petId,
    deviceId: localDeviceId,
    timestamp: resolveLitterTimestamp(timeOut, timeIn, fallbackSeconds(source)),
    data: {
      type: 'litterbox_use',
      elimination_type: 'unknown',
      duration: resolveLitterDurationSeconds(record.duration, timeIn, timeOut),
    },
    ...(record.content?.petWeight != null
      ? { cat_weight_grams: record.content.petWeight }
      : {}),
    external_id: litterExternalId(timeIn),
    provider_data: {
      provider: 'petkit',
      record: source.list,
      cloud_event_id: record.eventId ?? undefined,
      cloud_pet_id: record.petId ?? undefined,
      cloud_pet_name: record.petName ?? undefined,
    },
    ...(identification
      ? { attributed_by: PETKIT_ATTRIBUTION_SOURCE[identification] }
      : {}),
    raw_data: null,
  };
}

export function mapLitterVisitRecordToEvent(options: {
  record: LitterVisitRecord;
  localDeviceId: number;
  accountConfig: PetKitAccountConfig;
  sessionPet?: ResolvedPet | null;
  localPetWeights?: ReadonlyMap<number, number>;
}): PetKitRecordEvent<LitterboxUseEventData> | null {
  const { record, ...rest } = options;
  return mapLitterDatapointToEvent({
    ...rest,
    source: { list: 'visit', record },
  });
}

export function mapPetOutGraphEntryToEvent(options: {
  record: PetOutGraphEntry;
  localDeviceId: number;
  accountConfig: PetKitAccountConfig;
  sessionPet?: ResolvedPet | null;
  localPetWeights?: ReadonlyMap<number, number>;
}): PetKitRecordEvent<LitterboxUseEventData> | null {
  const { record, ...rest } = options;
  return mapLitterDatapointToEvent({
    ...rest,
    source: { list: 'graph', record },
  });
}
