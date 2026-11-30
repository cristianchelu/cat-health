import { subDays } from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';
import type { Kysely } from 'kysely';
import type { Database } from '../../database/index.ts';
import { parseStoredEventData } from '../../database/types/storedEventData.ts';
import { isBucketTracked } from './analyticsCoverage.ts';
import {
  bucketsToUntrackedIntervals,
  computeUntrackedBuckets,
  type UntrackedInterval,
} from './trendCoverage.ts';

export interface WeightTrendPoint {
  date: string;
  weight: number;
  timestamp: string;
  /** Whether a litterbox covered the day of the weigh-in. */
  tracked: boolean;
}

export interface WeightTrendResult {
  points: WeightTrendPoint[];
  untrackedIntervals: UntrackedInterval[];
  untrackedDayIntervals: UntrackedInterval[];
  rangeStart: string;
  rangeEnd: string;
  todayTracked: boolean;
}

/** A pet's weigh-ins over the last `days`, with the litterbox coverage they are read against. */
export async function loadWeightTrends(
  db: Kysely<Database>,
  petId: number,
  days: number,
  timezone: string,
): Promise<WeightTrendResult> {
  const rangeStart = days < 9999 ? subDays(new Date(), days) : new Date(0);
  const rangeEnd = new Date();

  let query = db
    .selectFrom('event')
    .selectAll()
    .where('pet_id', '=', petId)
    .where('type', '=', 'weight_measurement')
    .orderBy('timestamp', 'asc');

  if (days < 9999) {
    query = query.where('timestamp', '>=', rangeStart);
  }

  const [weightEvents, untrackedDayBuckets, untrackedHourBuckets] =
    await Promise.all([
      query.execute(),
      computeUntrackedBuckets(db, {
        petId,
        deviceClass: 'litterbox',
        range: { start: rangeStart, end: rangeEnd },
        resolution: 'day',
        timezone,
      }),
      computeUntrackedBuckets(db, {
        petId,
        deviceClass: 'litterbox',
        range: { start: rangeStart, end: rangeEnd },
        resolution: 'hour',
        timezone,
      }),
    ]);

  const todayKey = formatInTimeZone(rangeEnd, timezone, 'yyyy-MM-dd');

  const points = weightEvents.flatMap((event) => {
    const data = parseStoredEventData(event.data);
    if (data?.type !== 'weight_measurement') return [];
    const date = formatInTimeZone(event.timestamp, timezone, 'yyyy-MM-dd');
    return [
      {
        date,
        weight: data.weight,
        timestamp: event.timestamp.toISOString(),
        tracked: isBucketTracked(date, untrackedDayBuckets),
      },
    ];
  });

  return {
    points,
    untrackedIntervals: bucketsToUntrackedIntervals(
      untrackedHourBuckets,
      'hour',
      timezone,
    ),
    untrackedDayIntervals: bucketsToUntrackedIntervals(
      untrackedDayBuckets,
      'day',
      timezone,
    ),
    rangeStart: rangeStart.toISOString(),
    rangeEnd: rangeEnd.toISOString(),
    todayTracked: isBucketTracked(todayKey, untrackedDayBuckets),
  };
}
