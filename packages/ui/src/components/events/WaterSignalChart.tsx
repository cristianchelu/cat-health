import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { emaSmooth, type WaterPeriod } from 'shared';
import { cn } from '@/lib/utils';
import { ChartLegend } from '@/components/charts/ChartLegend';
import { Trace } from '@/components/charts/Trace';
import {
  TraceBands,
  TraceLine,
  type TraceBand,
} from '@/components/charts/TraceLayers';

import './WaterSignalChart.css';

interface WaterSignalChartProps extends React.ComponentProps<'div'> {
  /** Bowl load samples, unsmoothed — smoothed here the way the analyzer does. */
  weights: number[];
  periods: WaterPeriod[];
  /** `inline` for a trace on a page among other things; see `ChartLegend`. */
  legendVariant?: 'bar' | 'inline';
  /** Passed through to the trace; the page decides how tall a track is. */
  height?: number;
}

const STATE_COLORS: Record<string, string> = {
  drinking: 'var(--color-signal-drinking)',
  spill: 'var(--color-signal-spill)',
  noise: 'var(--color-signal-noise)',
};

/**
 * A drink, as the fountain's scale saw it: the bowl emptying, and which
 * stretches of that the analyzer counted as the cat taking water.
 */
const WaterSignalChart = React.forwardRef<
  HTMLDivElement,
  WaterSignalChartProps
>(
  (
    { className, weights, periods, legendVariant = 'bar', height, ...props },
    ref,
  ) => {
    const { t } = useTranslation();

    const smoothed = React.useMemo(() => emaSmooth(weights), [weights]);

    const bands = React.useMemo<TraceBand[]>(
      () =>
        periods.map((period, i) => ({
          key: `${period.state}-${i}`,
          start: period.start,
          end: period.end,
          color: STATE_COLORS[period.state] ?? 'transparent',
        })),
      [periods],
    );

    return (
      <div className={cn('water-signal-chart', className)} ref={ref} {...props}>
        <Trace values={smoothed} height={height}>
          <TraceBands bands={bands} />
          <TraceLine />
        </Trace>
        <ChartLegend
          variant={legendVariant}
          items={[
            {
              tone: STATE_COLORS.drinking,
              label: t('event_details.legend_drinking'),
            },
            {
              tone: STATE_COLORS.spill,
              label: t('event_details.legend_spill'),
            },
            {
              tone: STATE_COLORS.noise,
              label: t('event_details.legend_noise'),
            },
          ]}
        />
      </div>
    );
  },
);

WaterSignalChart.displayName = 'WaterSignalChart';

export { type WaterSignalChartProps };
export default WaterSignalChart;
