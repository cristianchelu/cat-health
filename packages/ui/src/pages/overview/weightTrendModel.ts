import { differenceInDays } from 'date-fns';
import { daysInWeek } from 'date-fns/constants';
import { MAX_WEEKLY_WEIGHT_LOSS } from 'shared';

export type WeightTrend = 'gaining' | 'stable' | 'losing';
export type WeightTrendTone = 'good' | 'warning' | 'neutral';
export type TargetSide = 'over' | 'on' | 'under';

/** One weight, in grams, and when it was taken. */
interface Weight {
  weight: number;
  timestamp: string;
}

/**
 * A difference smaller than this share of the weight is no difference, over
 * time or from the target. It has no published source: it keeps ordinary
 * day-to-day swings quiet.
 */
const NEGLIGIBLE_SHARE = 0.01;

function changeShare(first: Weight, last: Weight): number {
  if (first.weight <= 0) return 0;
  return (last.weight - first.weight) / first.weight;
}

/** Which way the weight went between two weigh-ins. */
export function weightTrend(first: Weight, last: Weight): WeightTrend {
  const change = changeShare(first, last);
  if (Math.abs(change) < NEGLIGIBLE_SHARE) return 'stable';
  return change > 0 ? 'gaining' : 'losing';
}

/** The target weight, in grams, and the side of it her shown weight is on. */
export interface WeightTarget {
  weight: number;
  side: TargetSide;
}

/** Which side of the target a weight is on. */
export function targetSide(weight: number, target: number): TargetSide {
  if (Math.abs(weight - target) < target * NEGLIGIBLE_SHARE) return 'on';
  return weight > target ? 'over' : 'under';
}

/**
 * Whether more came off between two weigh-ins than `MAX_WEEKLY_WEIGHT_LOSS`
 * allows. Less than a week counts as a whole one, so a single light reading
 * is not multiplied into a weekly rate.
 */
function isLosingTooFast(first: Weight, last: Weight): boolean {
  const days = differenceInDays(last.timestamp, first.timestamp);
  const weeks = Math.max(1, days / daysInWeek);
  return -changeShare(first, last) / weeks > MAX_WEEKLY_WEIGHT_LOSS;
}

const TONE_WITHOUT_TARGET: Record<WeightTrend, WeightTrendTone> = {
  gaining: 'good',
  stable: 'neutral',
  losing: 'warning',
};

const TONE_BY_SIDE: Record<TargetSide, Record<WeightTrend, WeightTrendTone>> = {
  over: { gaining: 'warning', stable: 'neutral', losing: 'good' },
  on: { gaining: 'good', stable: 'good', losing: 'good' },
  under: { gaining: 'good', stable: 'neutral', losing: 'warning' },
};

/** How the change between two weigh-ins reads: good when it leads to the target or stays on it. */
export function weightTrendTone(
  first: Weight,
  last: Weight,
  side: TargetSide | null,
): WeightTrendTone {
  const trend = weightTrend(first, last);
  if (side === null) return TONE_WITHOUT_TARGET[trend];
  if (isLosingTooFast(first, last)) return 'warning';
  return TONE_BY_SIDE[side][trend];
}

/** A chart's vertical scale: `top` and `bottom` in grams, drawn at `topAt` and `bottomAt` of its height. */
export interface WeightScale {
  top: number;
  bottom: number;
  topAt: number;
  bottomAt: number;
  /** Which way a target too far to draw lies. */
  targetBeyond: 'above' | 'below' | null;
}

/** The least the chart spans, in grams, so daily noise on a flat weight stays flat. */
const MIN_SPAN_G = 500;
/** How far outside her own weights the target is still drawn, in grams; past it her line would look flat. */
const MAX_TARGET_GAP_G = 1100;

/**
 * The scale that fits a run of weights and, when it is near enough, the target.
 * The shares of the height are layout: they keep the curve clear of the header.
 */
export function weightScale(
  weights: readonly number[],
  target: WeightTarget | null,
): WeightScale {
  const lowest = Math.min(...weights);
  const highest = Math.max(...weights);
  const middle = (lowest + highest) / 2;
  const span = Math.max(highest - lowest, MIN_SPAN_G);
  const centred = { top: middle + span / 2, bottom: middle - span / 2 };

  if (target === null) {
    return { ...centred, topAt: 1 / 12, bottomAt: 11 / 12, targetBeyond: null };
  }

  const top = Math.max(highest, target.weight);
  const bottom = Math.min(lowest, target.weight);
  const isTooFar = top - bottom - (highest - lowest) > MAX_TARGET_GAP_G;
  if (isTooFar && target.side === 'over') {
    return { ...centred, topAt: 0.23, bottomAt: 0.62, targetBeyond: 'below' };
  }
  if (isTooFar && target.side === 'under') {
    return { ...centred, topAt: 0.52, bottomAt: 0.82, targetBeyond: 'above' };
  }

  const spare = Math.max(0, MIN_SPAN_G - (top - bottom));
  const spareAbove = { over: spare, on: spare / 2, under: 0 }[target.side];
  return {
    top: top + spareAbove,
    bottom: bottom - (spare - spareAbove),
    topAt: 0.23,
    bottomAt: 0.76,
    targetBeyond: null,
  };
}

/** Where a weight sits on a scale, as a share of the chart's height from the top. */
export function weightAt(scale: WeightScale, weight: number): number {
  const { top, bottom, topAt, bottomAt } = scale;
  return topAt + ((top - weight) / (top - bottom)) * (bottomAt - topAt);
}
