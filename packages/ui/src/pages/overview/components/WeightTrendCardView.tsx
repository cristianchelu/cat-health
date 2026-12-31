import * as React from 'react';
import { Card, CardHeader, CardContent } from '@/components/ui/Card';
import { ArrowRight, ChevronsDown, ChevronsUp, Scale } from 'lucide-react';
import { cn } from '@/lib/utils';
import UntrackedRegionOverlay from '@/components/charts/UntrackedRegionOverlay';
import type { UntrackedIntervalDTO, WeightTrendPointDTO } from 'shared';

import {
  weightAt,
  weightScale,
  type WeightScale,
  type WeightTarget,
  type WeightTrend,
  type WeightTrendTone,
} from '../weightTrendModel';
import { openableCard } from './openableCard';
import './WeightTrendCard.css';

/** A sudden change, drawn over the trend and the target. */
export interface WeightAlarm {
  direction: 'down' | 'up';
  /** The last weigh-in before the change, in epoch ms: where the chart turns red. */
  since: number;
  /** What it is, for a screen reader. */
  label: string;
  /** Opens the weigh-in, to read or correct it. */
  onOpen: () => void;
}

export type WeightTrendCardState =
  | { status: 'loading' }
  | { status: 'empty' }
  | { status: 'error' }
  | {
      status: 'data';
      points: WeightTrendPointDTO[];
      /** Right edge of the plotted time range, in epoch ms. */
      rangeEnd: number;
      untrackedIntervals: UntrackedIntervalDTO[];
      trend: WeightTrend;
      trendTone: WeightTrendTone;
      target: WeightTarget | null;
      alarm: WeightAlarm | null;
      /** Preformatted header weight (e.g. "4.20 kg"), or null when untracked. */
      headerWeightLabel: string | null;
      /** How far the header weight is from the target, or from before a sudden change, when it is known. */
      differenceLabel: string | null;
      /** Preformatted relative/short timestamp for the header weight, or null to leave it out. */
      timeLabel: string | null;
    };

export interface WeightTrendCardViewProps {
  state: WeightTrendCardState;
  /** Text rendered in the chart slot when there is no weight history. */
  emptyLabel: string;
  errorLabel: string;
  /** Placeholder shown when the header weight is unavailable (e.g. "-.-- kg"). */
  placeholder: string;
}

const CHART_WIDTH = 300;
const CHART_HEIGHT = 75;

interface ChartPoint {
  x: number;
  y: number;
  weight: number;
  timestamp: string;
}

function timeToX(
  time: number,
  rangeStart: number,
  rangeEnd: number,
  width: number,
): number {
  if (rangeEnd <= rangeStart) {
    return 0;
  }

  const clamped = Math.min(Math.max(time, rangeStart), rangeEnd);
  return ((clamped - rangeStart) / (rangeEnd - rangeStart)) * width;
}

// Fritsch-Carlson monotone cubic Hermite tangents: unlike a plain
// Catmull-Rom fit, this keeps the curve's x strictly non-decreasing (no
// backward loops between unevenly time-spaced points) and never overshoots
// past a point's neighbors (no bumps that aren't in the data).
function monotoneCubicTangents(points: ChartPoint[]): number[] {
  const n = points.length;
  const tangents = new Array(n).fill(0);
  const deltas = new Array(n - 1).fill(0);

  for (let i = 0; i < n - 1; i++) {
    const dx = points[i + 1].x - points[i].x;
    deltas[i] = dx === 0 ? 0 : (points[i + 1].y - points[i].y) / dx;
  }

  tangents[0] = deltas[0];
  tangents[n - 1] = deltas[n - 2];
  for (let i = 1; i < n - 1; i++) {
    tangents[i] =
      deltas[i - 1] * deltas[i] <= 0 ? 0 : (deltas[i - 1] + deltas[i]) / 2;
  }

  for (let i = 0; i < n - 1; i++) {
    const d = deltas[i];
    if (d === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
      continue;
    }

    const alpha = tangents[i] / d;
    const beta = tangents[i + 1] / d;
    const magnitude = Math.hypot(alpha, beta);
    if (magnitude > 3) {
      const tau = 3 / magnitude;
      tangents[i] = tau * alpha * d;
      tangents[i + 1] = tau * beta * d;
    }
  }

  return tangents;
}

function createSmoothLinePath(points: ChartPoint[]): string {
  if (points.length === 0) {
    return '';
  }

  if (points.length === 1) {
    return `M ${points[0].x} ${points[0].y}`;
  }

  const tangents = monotoneCubicTangents(points);
  let path = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const h = p1.x - p0.x;

    const cp1x = p0.x + h / 3;
    const cp1y = p0.y + (tangents[i] * h) / 3;
    const cp2x = p1.x - h / 3;
    const cp2y = p1.y - (tangents[i + 1] * h) / 3;

    path += ` C ${cp1x} ${cp1y} ${cp2x} ${cp2y} ${p1.x} ${p1.y}`;
  }

  return path;
}

function createSmoothAreaPath(points: ChartPoint[], height: number): string {
  const linePath = createSmoothLinePath(points);
  if (!linePath || points.length < 2) {
    return '';
  }

  const last = points[points.length - 1];
  const first = points[0];
  return `${linePath} L ${last.x} ${height} L ${first.x} ${height} Z`;
}

// Carries the last known weight flat out to the right edge of the chart so
// the plot never leaves a blank gap between the last reading and "now" —
// the untracked overlay indicates whether that carried-forward stretch is
// actually stale.
function extendToChartEdge(
  points: ChartPoint[],
  chartWidth: number,
): ChartPoint[] {
  const last = points[points.length - 1];
  if (!last || last.x >= chartWidth) {
    return points;
  }

  return [...points, { ...last, x: chartWidth }];
}

interface DailyWeightPoint {
  weight: number;
  timestamp: string;
}

// Litterbox-triggered weigh-ins are noisy (litter debris, partial stance);
// several can land on the same day and zigzag by tens of grams. Collapsing
// each day to its median gives the curve one representative value per day
// instead of every raw reading, which is what actually removes the zigzag —
// no amount of curve smoothing can do it, since smoothing still has to pass
// through every real value it's given.
function aggregateDailyMedian(
  points: WeightTrendPointDTO[],
): DailyWeightPoint[] {
  const byDate = new Map<string, WeightTrendPointDTO[]>();
  for (const point of points) {
    const bucket = byDate.get(point.date);
    if (bucket) {
      bucket.push(point);
    } else {
      byDate.set(point.date, [point]);
    }
  }

  return [...byDate.values()].map((dayPoints) => {
    const weights = [...dayPoints.map((p) => p.weight)].sort((a, b) => a - b);
    const mid = Math.floor(weights.length / 2);
    const median =
      weights.length % 2 === 0
        ? (weights[mid - 1] + weights[mid]) / 2
        : weights[mid];

    return {
      weight: median,
      timestamp: dayPoints[dayPoints.length - 1].timestamp,
    };
  });
}

function toChartPoints(
  points: DailyWeightPoint[],
  rangeStart: number,
  rangeEnd: number,
  scale: WeightScale,
): ChartPoint[] {
  return points.map((point) => ({
    x: timeToX(
      new Date(point.timestamp).getTime(),
      rangeStart,
      rangeEnd,
      CHART_WIDTH,
    ),
    y: weightAt(scale, point.weight) * CHART_HEIGHT,
    weight: point.weight,
    timestamp: point.timestamp,
  }));
}

interface GradientProps {
  id: string;
  color?: string;
  /** The heights the fade starts and ends at. */
  from: number;
  to: number;
  fromOpacity: number;
  toOpacity: number;
}

const FillGradient: React.FC<GradientProps> = ({
  id,
  color = 'var(--color-primary)',
  from,
  to,
  fromOpacity,
  toOpacity,
}) => (
  <linearGradient
    id={id}
    gradientUnits="userSpaceOnUse"
    x1="0"
    x2="0"
    y1={from}
    y2={to}
  >
    <stop offset="0%" stopColor={color} stopOpacity={fromOpacity} />
    <stop offset="100%" stopColor={color} stopOpacity={toOpacity} />
  </linearGradient>
);

interface LineProps {
  path: string;
  color: string;
}

const WeightLine: React.FC<LineProps> = ({ path, color }) => (
  <path
    d={path}
    fill="none"
    stroke={color}
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  />
);

interface AreaProps {
  path: string;
  /** Height of the curve's highest point. */
  curveTop: number;
}

const WeightArea: React.FC<AreaProps> = ({ path, curveTop }) => (
  <>
    <defs>
      <FillGradient
        id="weight-trend-fill"
        from={curveTop}
        to={CHART_HEIGHT}
        fromOpacity={0.3}
        toOpacity={0.1}
      />
    </defs>
    <path d={path} fill="url(#weight-trend-fill)" />
  </>
);

/** The area under the curve, stronger where it rises above the target. */
const WeightAreaAgainstTarget: React.FC<AreaProps & { targetY: number }> = ({
  path,
  curveTop,
  targetY,
}) => {
  const isAllBelow = curveTop >= targetY;
  return (
    <>
      <defs>
        <FillGradient
          id="weight-trend-fill"
          from={Math.max(curveTop, targetY)}
          to={CHART_HEIGHT}
          fromOpacity={isAllBelow ? 0.4 : 0.3}
          toOpacity={0.1}
        />
        <FillGradient
          id="weight-trend-fill-over"
          from={curveTop}
          to={targetY}
          fromOpacity={0.7}
          toOpacity={0.45}
        />
        <clipPath id="weight-trend-below-target">
          <rect
            y={targetY}
            width={CHART_WIDTH}
            height={CHART_HEIGHT - targetY}
          />
        </clipPath>
        <clipPath id="weight-trend-above-target">
          <rect width={CHART_WIDTH} height={targetY} />
        </clipPath>
      </defs>
      <path
        d={path}
        fill="url(#weight-trend-fill)"
        clipPath="url(#weight-trend-below-target)"
      />
      <path
        d={path}
        fill="url(#weight-trend-fill-over)"
        clipPath="url(#weight-trend-above-target)"
      />
    </>
  );
};

/** The curve and its area turning red from the last weigh-in before a sudden change. */
const AlarmOverlay: React.FC<
  AreaProps & { linePath: string; /** Where the red starts. */ fromX: number }
> = ({ path, linePath, curveTop, fromX }) => (
  <>
    <defs>
      <linearGradient
        id="weight-alarm-fade"
        gradientUnits="userSpaceOnUse"
        x1={fromX}
        x2={fromX + (CHART_WIDTH - fromX) / 2}
        y1="0"
        y2="0"
      >
        <stop offset="0%" stopColor="white" stopOpacity="0" />
        <stop offset="100%" stopColor="white" />
      </linearGradient>
      <mask id="weight-alarm-mask">
        <rect
          width={CHART_WIDTH}
          height={CHART_HEIGHT}
          fill="url(#weight-alarm-fade)"
        />
      </mask>
      <FillGradient
        id="weight-alarm-fill"
        color="var(--color-error)"
        from={curveTop}
        to={CHART_HEIGHT}
        fromOpacity={0.75}
        toOpacity={0.35}
      />
    </defs>
    <g mask="url(#weight-alarm-mask)">
      <path d={path} fill="url(#weight-alarm-fill)" />
      <WeightLine path={linePath} color="var(--color-error)" />
    </g>
  </>
);

/** The target's height on the chart, held at the edge it lies beyond when it is off the scale. */
function targetHeight(scale: WeightScale, target: WeightTarget): number {
  if (scale.targetBeyond === 'above') return 0;
  if (scale.targetBeyond === 'below') return CHART_HEIGHT;
  return weightAt(scale, target.weight) * CHART_HEIGHT;
}

const WeightTrendCardView: React.FC<WeightTrendCardViewProps> = ({
  state,
  emptyLabel,
  errorLabel,
  placeholder,
}) => {
  if (state.status === 'empty' || state.status === 'error') {
    return (
      <Card className="weight-trend-card">
        <CardHeader>
          <Scale style={{ marginRight: 'auto' }} />
          <span className="weight-value">{placeholder}</span>
        </CardHeader>
        <CardContent noPadding empty className="weight-chart-slot">
          <p>{state.status === 'error' ? errorLabel : emptyLabel}</p>
        </CardContent>
      </Card>
    );
  }

  if (state.status === 'loading') {
    return (
      <Card className="weight-trend-card" isLoading>
        <CardHeader>
          <Scale style={{ marginRight: 'auto' }} />
          <div
            className="weight-trend-info weight-trend-info--pending"
            aria-hidden
          >
            <ArrowRight className={cn('trend-icon', 'stable', 'neutral')} />
            <div className="weight-value">{placeholder}</div>
            <div className="weight-time">{' '}</div>
          </div>
        </CardHeader>
        <CardContent noPadding className="weight-chart-slot">
          <div className="weight-chart" aria-hidden />
        </CardContent>
      </Card>
    );
  }

  const {
    points,
    rangeEnd,
    untrackedIntervals,
    trend,
    trendTone,
    target,
    alarm,
    headerWeightLabel,
    differenceLabel,
    timeLabel,
  } = state;

  const dailyPoints = aggregateDailyMedian(points);
  // Anchor the left edge to the first available reading rather than the fixed
  // lookback window, so the plotted line always reaches x=0 instead of leaving
  // a gap when history is shorter than the requested range.
  const chartStart = new Date(dailyPoints[0].timestamp).getTime();

  const scale = weightScale(
    dailyPoints.map((point) => point.weight),
    target,
  );
  const chartPoints = extendToChartEdge(
    toChartPoints(dailyPoints, chartStart, rangeEnd, scale),
    CHART_WIDTH,
  );
  const areaPath = createSmoothAreaPath(chartPoints, CHART_HEIGHT);
  const linePath = createSmoothLinePath(chartPoints);
  const curveTop = Math.min(...chartPoints.map((point) => point.y));
  const targetY = target && targetHeight(scale, target);

  const arrow = () => {
    if (!alarm) {
      return <ArrowRight className={cn('trend-icon', trend, trendTone)} />;
    }
    if (headerWeightLabel === null) return null;
    const Arrow = alarm.direction === 'down' ? ChevronsDown : ChevronsUp;
    return <Arrow className={cn('alarm-arrow', alarm.direction)} />;
  };

  return (
    <Card
      className={cn('weight-trend-card', { alarming: alarm !== null })}
      {...(alarm && openableCard(alarm.onOpen))}
    >
      <CardHeader>
        <Scale style={{ marginRight: 'auto' }} />
        <div className="weight-trend-info">
          {arrow()}
          <div
            className={cn('weight-value', {
              'weight-value--untracked': headerWeightLabel == null,
            })}
          >
            {headerWeightLabel ?? placeholder}
          </div>
          <div className="weight-time">
            {[differenceLabel, timeLabel].filter(Boolean).join(' · ')}
          </div>
        </div>
      </CardHeader>
      <CardContent noPadding className="weight-chart-slot">
        <svg
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          className="weight-chart"
          preserveAspectRatio="none"
          {...(alarm && { role: 'img', 'aria-label': alarm.label })}
        >
          {targetY === null ? (
            <WeightArea path={areaPath} curveTop={curveTop} />
          ) : (
            <WeightAreaAgainstTarget
              path={areaPath}
              curveTop={curveTop}
              targetY={targetY}
            />
          )}
          <WeightLine path={linePath} color="var(--color-primary)" />
          {alarm && (
            <AlarmOverlay
              path={areaPath}
              linePath={linePath}
              curveTop={curveTop}
              fromX={timeToX(alarm.since, chartStart, rangeEnd, CHART_WIDTH)}
            />
          )}
          <UntrackedRegionOverlay
            intervals={untrackedIntervals}
            minTime={chartStart}
            maxTime={rangeEnd}
            patternId="weight-trend-untracked"
            chartWidth={CHART_WIDTH}
            chartHeight={CHART_HEIGHT}
            fadeFromTop
          />
          {targetY !== null && scale.targetBeyond === null && (
            <line
              className="target-line"
              x2={CHART_WIDTH}
              y1={targetY}
              y2={targetY}
            />
          )}
        </svg>
      </CardContent>
    </Card>
  );
};

export default WeightTrendCardView;
