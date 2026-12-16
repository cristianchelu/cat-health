import type { FoodServedEventData } from '../../../../domain/events.ts';
import type { RecordExternalDeviceEventInput } from '../../../events/recordDeviceEvent.ts';
import {
  PETLIBRO_DISPENSE_RECORD_TYPE,
  PETLIBRO_NOMINAL_GRAMS_PER_PORTION,
  PETLIBRO_SCHEDULED_FEED_EVENT_TYPE,
  PETLIBRO_PRODUCTS_WITHOUT_WORK_RECORDS,
  PETLIBRO_WORK_RECORD_BACKFILL_MS,
  PETLIBRO_WORK_RECORD_OVERLAP_MS,
} from './constants.ts';
import type {
  PetLibroDeviceConfig,
  PetLibroWorkRecord,
} from './petlibroSchemas.ts';

/** Whether a feeder product files the work records its dispenses are read from. */
export function filesWorkRecords(productName: string | undefined): boolean {
  return (
    productName == null ||
    !PETLIBRO_PRODUCTS_WITHOUT_WORK_RECORDS.has(productName)
  );
}

/** One completed release from a feeder's hopper. */
export interface PetLibroDispense {
  id: string;
  recordTime: number;
  portions: number;
  scheduled: boolean;
}

/**
 * The dispenses among a device's work records, oldest first and one per
 * record. A record that released nothing put no food in the bowl, so it is
 * not a serving.
 */
export function dispensesFromRecords(
  records: readonly PetLibroWorkRecord[],
): PetLibroDispense[] {
  const byId = new Map<string, PetLibroDispense>();
  for (const record of records) {
    if (record.type !== PETLIBRO_DISPENSE_RECORD_TYPE) continue;
    const portions = record.actualGrainNum;
    if (portions == null || !Number.isFinite(portions) || portions <= 0) {
      continue;
    }
    byId.set(record.id, {
      id: record.id,
      recordTime: record.recordTime,
      portions,
      scheduled: record.eventType === PETLIBRO_SCHEDULED_FEED_EVENT_TYPE,
    });
  }
  return [...byId.values()].sort((a, b) => a.recordTime - b.recordTime);
}

/** Grams in one of a feeder's portions, and where that figure came from. */
export interface PortionGrams {
  grams: number;
  source: 'weighed' | 'device' | 'nominal';
}

/**
 * The user's weighing, else the ratio the device reports, else the app's
 * nominal portion.
 */
export function gramsPerPortion(
  config: PetLibroDeviceConfig | undefined,
  deviceRatio?: number | null,
): PortionGrams {
  if (config?.grams_per_portion != null) {
    return { grams: config.grams_per_portion, source: 'weighed' };
  }
  if (deviceRatio != null && deviceRatio > 0) {
    return { grams: deviceRatio, source: 'device' };
  }
  return { grams: PETLIBRO_NOMINAL_GRAMS_PER_PORTION, source: 'nominal' };
}

/** A dispense as the event that records it. */
export type PetLibroDispenseEvent = Pick<
  RecordExternalDeviceEventInput<FoodServedEventData>,
  'timestamp' | 'data' | 'caused_by' | 'external_id' | 'provider_data'
>;

/**
 * A metered release, as food put in the bowl. It says nothing about who ate
 * it, so it is never intake. A scheduled release is the device's own; a
 * record that does not say what triggered it is `unknown`.
 */
export function dispenseEvent(
  dispense: PetLibroDispense,
  portion: PortionGrams,
  foodId: number | undefined,
): PetLibroDispenseEvent {
  return {
    timestamp: new Date(dispense.recordTime),
    data: {
      type: 'food_served',
      food_type: 'dry',
      amount: dispense.portions * portion.grams,
      ...(foodId != null ? { food_id: foodId } : {}),
    },
    caused_by: dispense.scheduled ? 'device' : 'unknown',
    external_id: `work-record:${dispense.id}`,
    provider_data: {
      provider: 'petlibro',
      portions: dispense.portions,
      grams_per_portion_source: portion.source,
    },
  };
}

/**
 * The window a device's next poll asks for. The cursor is where the last
 * fully ingested window ended; the poll starts a little before it, so a record
 * the cloud files late is still seen, and a device never synced starts at the
 * backfill horizon.
 */
export function workRecordWindow(
  cursor: number | undefined,
  now: number,
): { startTime: number; endTime: number } {
  const startTime =
    cursor == null
      ? now - PETLIBRO_WORK_RECORD_BACKFILL_MS
      : cursor - PETLIBRO_WORK_RECORD_OVERLAP_MS;
  return { startTime, endTime: now };
}
