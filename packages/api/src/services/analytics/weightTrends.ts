import { min, subDays } from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';
import type { Kysely } from 'kysely';
import { ageInMonths, KITTEN, type SuddenWeightChangeDTO } from 'shared';
import type { Database } from '../../database/index.ts';
import { parseStoredEventData } from '../../database/types/storedEventData.ts';
import { formatBirthDate } from '../../helpers/birthDate.ts';
import { loadTargetEvents } from '../nutrition/dietaryNeeds.ts';
import { targetsAt } from '../nutrition/intakeTargets.ts';
import {
  isBucketTracked,
  snapIntervalsToBuckets,
} from './analyticsCoverage.ts';
import {
  SUDDEN_CHANGE_WINDOW_DAYS,
  suddenWeightChange,
  type SuddenWeightChange,
} from './suddenWeightChange.ts';
import {
  bucketsToUntrackedIntervals,
  loadUntrackedIntervals,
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
  /** The target weight in effect now, in grams; null when none is set. */
  targetWeight: number | null;
  /** The sudden change her latest weigh-in shows, whatever range was asked for. */
  suddenChange: SuddenWeightChangeDTO | null;
}

/** The rule's answer as the API sends it. */
function suddenChangeDto(
  change: SuddenWeightChange | null,
): SuddenWeightChangeDTO | null {
  if (!change) return null;
  return {
    eventId: change.eventId,
    referenceWeight: change.referenceG,
    since: change.since.toISOString(),
  };
}

function isKittenOn(birthDate: string | null, day: string): boolean {
  return birthDate !== null && ageInMonths(birthDate, day) < KITTEN[1];
}

/** A pet's weigh-ins over the last `days`, with the litterbox coverage and target weight they are read against. */
export async function loadWeightTrends(
  db: Kysely<Database>,
  petId: number,
  days: number,
  timezone: string,
): Promise<WeightTrendResult> {
  const rangeStart = days < 9999 ? subDays(new Date(), days) : new Date(0);
  const rangeEnd = new Date();

  const [weightEvents, untracked, targetEvents, pet] = await Promise.all([
    db
      .selectFrom('event')
      .select(['id', 'parent_event_id', 'timestamp', 'data'])
      .where('pet_id', '=', petId)
      .where('type', '=', 'weight_measurement')
      .where(
        'timestamp',
        '>=',
        min([rangeStart, subDays(rangeEnd, SUDDEN_CHANGE_WINDOW_DAYS)]),
      )
      .orderBy('timestamp', 'asc')
      .execute(),
    loadUntrackedIntervals(db, {
      petId,
      deviceClass: 'litterbox',
      range: { start: rangeStart, end: rangeEnd },
    }),
    loadTargetEvents(db, [petId], rangeEnd),
    db
      .selectFrom('pet')
      .select('birth_date')
      .where('id', '=', petId)
      .executeTakeFirst(),
  ]);
  const untrackedDayBuckets = snapIntervalsToBuckets(
    untracked,
    'day',
    timezone,
  );
  const untrackedHourBuckets = snapIntervalsToBuckets(
    untracked,
    'hour',
    timezone,
  );

  const todayKey = formatInTimeZone(rangeEnd, timezone, 'yyyy-MM-dd');

  const weighIns = weightEvents.flatMap((event) => {
    const data = parseStoredEventData(event.data);
    if (data?.type !== 'weight_measurement') return [];
    return [
      {
        eventId: event.parent_event_id ?? event.id,
        at: event.timestamp,
        grams: data.weight,
      },
    ];
  });

  const points = weighIns
    .filter(({ at }) => at >= rangeStart)
    .map(({ at, grams }) => {
      const date = formatInTimeZone(at, timezone, 'yyyy-MM-dd');
      return {
        date,
        weight: grams,
        timestamp: at.toISOString(),
        tracked: isBucketTracked(date, untrackedDayBuckets),
      };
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
    targetWeight: targetsAt(targetEvents.get(petId) ?? [], rangeEnd)
      .targetWeightG,
    suddenChange: suddenChangeDto(
      suddenWeightChange({
        weighIns,
        timezone,
        isKitten: isKittenOn(
          formatBirthDate(pet?.birth_date ?? null),
          todayKey,
        ),
      }),
    ),
  };
}
