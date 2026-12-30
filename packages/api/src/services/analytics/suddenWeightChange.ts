import { differenceInCalendarDays, parseISO } from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';
import {
  NEGLIGIBLE_WEIGHT_CHANGE,
  SUDDEN_WEIGHT_GAIN,
  SUDDEN_WEIGHT_LOSS,
} from 'shared';

import { median, type WeighIn } from '../nutrition/intakeTargets.ts';

/**
 * How many days before a weigh-in it is compared with. The app's own, like the
 * other choices "Sudden weight change" in `docs/nutrition-sources.md` marks so.
 */
const REFERENCE_DAYS = 7;

/** The fewest weighed days that make a reference. */
const MIN_WEIGHED_DAYS = 3;

/** How long before the reference a weight still counts as hers to regain. */
const REGAIN_DAYS = 28;

/** How far back the rule needs weigh-ins to judge one from the past week. */
export const SUDDEN_CHANGE_WINDOW_DAYS = REFERENCE_DAYS * 2 + REGAIN_DAYS;

/** A weigh-in and the event it is read and corrected on. */
export interface EventWeighIn extends WeighIn {
  eventId: number;
}

export interface SuddenWeightChange {
  /** The event of the weigh-in that shows it. */
  eventId: number;
  /** What she weighed before, in grams: more than now after a loss, less after a gain. */
  referenceG: number;
  /** The last weigh-in before the change. */
  since: Date;
}

interface SuddenWeightChangeInput {
  /** Oldest first. */
  weighIns: readonly EventWeighIn[];
  timezone: string;
  /** A kitten gains by growing, so only a loss counts. */
  isKitten: boolean;
}

/**
 * What her latest weigh-in shows against the week before it: a loss of
 * `SUDDEN_WEIGHT_LOSS` from the second heaviest day, or a gain of
 * `SUDDEN_WEIGHT_GAIN` over the second lightest that isn't weight regained. A
 * day weighs what its middle reading says. Null when neither, and when too few
 * days were weighed to tell.
 */
export function suddenWeightChange({
  weighIns,
  timezone,
  isKitten,
}: SuddenWeightChangeInput): SuddenWeightChange | null {
  const latest = weighIns.at(-1);
  if (!latest) return null;

  const dayOf = ({ at }: WeighIn) =>
    formatInTimeZone(at, timezone, 'yyyy-MM-dd');
  const latestDay = parseISO(dayOf(latest));
  const between = (from: number, to: number) =>
    weighIns.filter((weighIn) => {
      const daysBefore = differenceInCalendarDays(
        latestDay,
        parseISO(dayOf(weighIn)),
      );
      return daysBefore >= from && daysBefore <= to;
    });
  /** What each weighed day came to, lightest first. */
  const dayWeights = (some: readonly EventWeighIn[]) =>
    [...Map.groupBy(some, dayOf).values()]
      .map((day) => median(day.map(({ grams }) => grams)))
      .sort((a, b) => a - b);

  const week = between(1, REFERENCE_DAYS);
  const weekWeights = dayWeights(week);
  if (weekWeights.length < MIN_WEIGHED_DAYS) return null;

  const changeFrom = (
    referenceG: number,
    isBefore: (grams: number) => boolean,
  ): SuddenWeightChange | null => {
    const lastBefore = week.findLast(({ grams }) => isBefore(grams));
    if (!lastBefore) return null;
    return { eventId: latest.eventId, referenceG, since: lastBefore.at };
  };

  const heavy = weekWeights[weekWeights.length - 2];
  if (latest.grams <= heavy * (1 - SUDDEN_WEIGHT_LOSS)) {
    const floor = heavy * (1 - NEGLIGIBLE_WEIGHT_CHANGE);
    return changeFrom(heavy, (grams) => grams >= floor);
  }

  const light = weekWeights[1];
  if (isKitten || latest.grams < light * (1 + SUDDEN_WEIGHT_GAIN)) return null;

  const earlier = dayWeights(
    between(REFERENCE_DAYS + 1, REFERENCE_DAYS + REGAIN_DAYS),
  );
  const heldBefore = earlier.at(-2) ?? 0;
  if (latest.grams <= heldBefore * (1 + NEGLIGIBLE_WEIGHT_CHANGE)) return null;

  const ceiling = light * (1 + NEGLIGIBLE_WEIGHT_CHANGE);
  return changeFrom(light, (grams) => grams <= ceiling);
}
