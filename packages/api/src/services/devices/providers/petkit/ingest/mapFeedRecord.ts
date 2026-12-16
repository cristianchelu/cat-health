import type { EventCauseDTO, PetKitAccountConfig } from 'shared';
import type {
  FoodIntakeEventData,
  FoodServedEventData,
} from '../../../../../domain/events.ts';
import type {
  FeederDispenseRecord,
  FeederEatRecord,
} from '../../../../../lib/petkit/types/feeder.ts';
import { dispenseExternalId, eatExternalId } from './externalId.ts';
import type { PetKitRecordEvent } from './ingestDatapoint.ts';
import {
  PETKIT_ATTRIBUTION_SOURCE,
  resolvePetId,
  type ResolvedPet,
} from './resolvePetId.ts';

function toEventTimestamp(seconds: number): Date {
  return new Date(seconds > 1_000_000_000_000 ? seconds : seconds * 1000);
}

/**
 * Eat record → `food_intake`. Consumption is grams if the device weighs it
 * (D3 `eatWeight`), otherwise the eating duration — the proxy for scale-less
 * camera feeders. Dispensed grams are a separate event; see
 * {@link mapDispenseRecordToEvent}.
 */
export function mapFeedRecordToEvent(options: {
  record: FeederEatRecord;
  localDeviceId: number;
  accountConfig: PetKitAccountConfig;
  sessionPet?: ResolvedPet | null;
  localPetWeights?: ReadonlyMap<number, number>;
}): PetKitRecordEvent<FoodIntakeEventData> | null {
  const { record, localDeviceId, accountConfig, sessionPet, localPetWeights } =
    options;

  if (record.eatStartTime == null || record.eatEndTime == null) return null;

  const { petId, identification } = resolvePetId({
    config: accountConfig,
    identity: {
      cloudPetId: record.petId,
      cloudPetName: null,
      petWeightGrams: null,
    },
    sessionPet,
    localPetWeights,
  });

  // Grams only when the device weighed it (D3); otherwise the eating window is
  // the consumption signal.
  const amount =
    record.eatWeight != null
      ? Math.max(0, Math.round(record.eatWeight))
      : undefined;
  const duration =
    record.duration ?? Math.max(0, record.eatEndTime - record.eatStartTime);

  return {
    pet_id: petId,
    deviceId: localDeviceId,
    timestamp: toEventTimestamp(record.eatEndTime),
    data: {
      type: 'food_intake',
      food_type: 'unknown',
      ...(amount != null ? { amount } : {}),
      duration,
    },
    external_id: eatExternalId({
      eventId: record.eventId,
      deviceId: record.deviceId,
      eatStartTime: record.eatStartTime,
      eatEndTime: record.eatEndTime,
    }),
    provider_data: {
      provider: 'petkit',
      cloud_event_id: record.eventId ?? undefined,
      cloud_pet_id: record.petId ?? undefined,
    },
    ...(identification
      ? { attributed_by: PETKIT_ATTRIBUTION_SOURCE[identification] }
      : {}),
    raw_data: null,
  };
}

/**
 * Who started a dispense, by PetKit's `src` code as homeassistant_petkit reads
 * it: the feeding plan is the feeder acting on its own, while a remote, app or
 * button feed is a person acting through it. Any other code says nothing.
 */
const DISPENSE_CAUSE_BY_SRC: ReadonlyMap<number, EventCauseDTO> = new Map([
  [1, 'device'],
  [2, 'human'],
  [3, 'human'],
  [4, 'human'],
]);

export function dispenseCause(src: number | null): EventCauseDTO {
  if (src == null) return 'unknown';
  return DISPENSE_CAUSE_BY_SRC.get(src) ?? 'unknown';
}

/**
 * Dispense record → `food_served`: grams the auger released into the bowl,
 * never pet-attributed. Only a feed whose outcome is `dispensed` and that moved
 * food becomes a serving. Prefers the measured `dispensedAmount`, falling back
 * to the planned grams.
 */
export function mapDispenseRecordToEvent(options: {
  record: FeederDispenseRecord;
  localDeviceId: number;
}): PetKitRecordEvent<FoodServedEventData> | null {
  const { record, localDeviceId } = options;

  if (record.outcome !== 'dispensed') return null;
  if (record.dispensedAt == null) return null;

  const actual = record.dispensedAmount ?? record.plannedAmount;
  if (actual == null) return null;
  const amount = Math.round(actual);
  if (amount <= 0) return null;

  return {
    deviceId: localDeviceId,
    timestamp: toEventTimestamp(record.dispensedAt),
    caused_by: dispenseCause(record.src),
    data: {
      type: 'food_served',
      food_type: 'unknown',
      amount,
    },
    external_id: dispenseExternalId({
      eventId: record.eventId,
      deviceId: record.deviceId,
      dispensedAt: record.dispensedAt,
    }),
    provider_data: {
      provider: 'petkit',
      cloud_event_id: record.eventId ?? undefined,
    },
    raw_data: null,
  };
}
