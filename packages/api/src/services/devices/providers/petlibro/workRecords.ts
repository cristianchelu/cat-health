import type { FoodServedEventData } from '../../../../domain/events.ts';
import type { RecordExternalDeviceEventInput } from '../../../events/recordDeviceEvent.ts';
import {
  PETLIBRO_DISPENSE_RECORD_TYPE,
  PETLIBRO_NOMINAL_GRAMS_PER_PORTION,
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
  recordTime: number;
  portions: number;
}

/**
 * The dispenses among a device's work records, oldest first and one per
 * instant. A record that released nothing put no food in the bowl, so it is
 * not a serving.
 */
export function dispensesFromRecords(
  records: readonly PetLibroWorkRecord[],
): PetLibroDispense[] {
  const byTime = new Map<number, PetLibroDispense>();
  for (const record of records) {
    if (record.type !== PETLIBRO_DISPENSE_RECORD_TYPE) continue;
    const portions = record.actualGrainNum;
    if (portions == null || !Number.isFinite(portions) || portions <= 0) {
      continue;
    }
    byTime.set(record.recordTime, {
      recordTime: record.recordTime,
      portions,
    });
  }
  return [...byTime.values()].sort((a, b) => a.recordTime - b.recordTime);
}

/**
 * Grams in one of a feeder's portions: the user's weighing, else the ratio
 * the cloud reports for the device, else the app's nominal portion.
 */
export function gramsPerPortion(
  config: PetLibroDeviceConfig | undefined,
  cloudRatio?: number | null,
): number {
  if (config?.grams_per_portion != null) return config.grams_per_portion;
  if (cloudRatio != null && cloudRatio > 0) return cloudRatio;
  return PETLIBRO_NOMINAL_GRAMS_PER_PORTION;
}

/** A dispense as the event that records it. */
export type PetLibroDispenseEvent = Pick<
  RecordExternalDeviceEventInput<FoodServedEventData>,
  'timestamp' | 'data' | 'caused_by' | 'external_id' | 'provider_data'
>;

/**
 * A metered release, as food put in the bowl. It says nothing about who ate
 * it, so it is never intake. `EventCauseSchema` says when a release is
 * `device` or `human`; a work record carries nothing that tells a scheduled
 * release from a manual one, so this, the one place deciding it, says `unknown`.
 */
export function dispenseEvent(
  dispense: PetLibroDispense,
  grams: number,
  foodId: number | undefined,
): PetLibroDispenseEvent {
  return {
    timestamp: new Date(dispense.recordTime),
    data: {
      type: 'food_served',
      food_type: 'dry',
      amount: dispense.portions * grams,
      ...(foodId != null ? { food_id: foodId } : {}),
    },
    caused_by: 'unknown',
    // A feeder cannot finish two releases in the same millisecond.
    external_id: `work-record:${dispense.recordTime}`,
    provider_data: { provider: 'petlibro', portions: dispense.portions },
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
