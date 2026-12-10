import { addDays, addHours } from 'date-fns';
import { fromZonedTime } from 'date-fns-tz';
import type { Kysely } from 'kysely';
import type { Database } from '../../database/index.ts';
import { getTrackingGapThresholdMinutes } from '../settings/appSettings.ts';
import {
  buildDeviceOutageIntervals,
  buildPetAwayIntervals,
  mergeUntrackedIntervals,
  resolveMonitorDevices,
  snapIntervalsToBuckets,
  type BucketResolution,
  type MonitorDeviceClass,
  type TimeInterval,
  type TimeRange,
} from './analyticsCoverage.ts';

export interface UntrackedInterval {
  start: string;
  end: string;
}

/** When the pet was away or a device of the class was dark, merged into one timeline. */
export async function loadUntrackedIntervals(
  db: Kysely<Database>,
  options: {
    petId: number;
    deviceClass: MonitorDeviceClass;
    range: TimeRange;
  },
): Promise<TimeInterval[]> {
  const { petId, deviceClass, range } = options;

  const [thresholdMinutes, deviceIds, petAway] = await Promise.all([
    getTrackingGapThresholdMinutes(db),
    resolveMonitorDevices(db, deviceClass),
    buildPetAwayIntervals(db, petId, range),
  ]);

  const deviceOutage = await buildDeviceOutageIntervals(
    db,
    deviceIds,
    range,
    thresholdMinutes,
  );

  return mergeUntrackedIntervals(petAway, deviceOutage);
}

export async function computeUntrackedBuckets(
  db: Kysely<Database>,
  options: {
    petId: number;
    deviceClass: MonitorDeviceClass;
    range: TimeRange;
    resolution: BucketResolution;
    timezone: string;
  },
): Promise<Set<string>> {
  const merged = await loadUntrackedIntervals(db, options);
  return snapIntervalsToBuckets(merged, options.resolution, options.timezone);
}

export function bucketsToUntrackedIntervals(
  buckets: ReadonlySet<string>,
  resolution: BucketResolution,
  timezone: string,
): UntrackedInterval[] {
  if (buckets.size === 0) {
    return [];
  }

  const sorted = [...buckets].sort();
  const intervals: UntrackedInterval[] = [];
  let current: { start: Date; end: Date } | null = null;

  const bucketStart = (key: string): Date =>
    resolution === 'day'
      ? fromZonedTime(`${key}T00:00:00`, timezone)
      : fromZonedTime(key, timezone);

  const bucketEnd = (start: Date): Date =>
    resolution === 'day' ? addDays(start, 1) : addHours(start, 1);

  for (const key of sorted) {
    const start = bucketStart(key);
    const end = bucketEnd(start);

    if (current && start.getTime() === current.end.getTime()) {
      current.end = end;
      continue;
    }
    if (current) {
      intervals.push({
        start: current.start.toISOString(),
        end: current.end.toISOString(),
      });
    }
    current = { start, end };
  }

  if (current) {
    intervals.push({
      start: current.start.toISOString(),
      end: current.end.toISOString(),
    });
  }

  return intervals;
}
