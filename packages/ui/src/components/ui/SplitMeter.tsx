import * as React from 'react';
import { cn } from '@/lib/utils';
import type { MeterTone } from './Meter';
import './SplitMeter.css';

interface SplitMeterCell {
  label: string;
  value: React.ReactNode;
  /** The meter under the label: a bar or a sensor's steps, drawn by the caller. */
  gauge: React.ReactNode;
  tone?: MeterTone;
}

interface SplitMeterProps extends Omit<
  React.ComponentProps<'div'>,
  'children'
> {
  cells: readonly [SplitMeterCell, SplitMeterCell];
}

/**
 * Two labelled meters sharing one slot, for hardware that reads two bowls or
 * hoppers independently. They answer the same question about one device, so they take
 * one slot between them rather than one each.
 */
const SplitMeter = React.forwardRef<HTMLDivElement, SplitMeterProps>(
  ({ cells, className, ...props }, ref) => (
    <div className={cn('split-meter', className)} ref={ref} {...props}>
      {cells.map((cell, index) => (
        <div className="split-meter-cell" key={index}>
          <div className="split-meter-head">
            <span className="split-meter-label">{cell.label}</span>
            <span className={cn('split-meter-value', 'tone', cell.tone)}>
              {cell.value}
            </span>
          </div>
          {cell.gauge}
        </div>
      ))}
    </div>
  ),
);

SplitMeter.displayName = 'SplitMeter';

export { SplitMeter, type SplitMeterProps, type SplitMeterCell };
