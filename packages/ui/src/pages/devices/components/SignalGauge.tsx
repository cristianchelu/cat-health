import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  scoreDeviceSignal,
  type SignalDisplay,
  type SignalLevelDisplay,
  type SignalSplitCell,
} from 'shared';
import { DepositPips } from '@/components/ui/DepositPips';
import { Meter, type MeterTone } from '@/components/ui/Meter';
import { SegmentMeter } from '@/components/ui/SegmentMeter';
import { SplitMeter, type SplitMeterCell } from '@/components/ui/SplitMeter';
import { SignalValue } from '@/components/devices/SignalValue';

/** A split cell's tone: stale with the reading, its own score where it has one, else the signal's. */
function cellTone(
  signalKey: string,
  half: SignalSplitCell,
  stale: boolean | undefined,
  signalTone: MeterTone,
): MeterTone {
  if (stale) return 'stale';
  if (!half.severity) return signalTone;
  return scoreDeviceSignal({ key: signalKey, severity: half.severity }).tone;
}

/** A level with nothing lit, for readings that are only last-known. */
const emptied = (display: SignalLevelDisplay): SignalLevelDisplay =>
  display.kind === 'bar' ? { ...display, fill: 0 } : { ...display, lit: 0 };

interface LevelGaugeProps {
  display: SignalDisplay;
  tone: MeterTone;
  label: string;
  size?: 'sm';
  className?: string;
}

/**
 * The meter a level is drawn as: a bar, or a sensor's own steps. Nothing for a
 * display that is not a level, which is what a meta line wants.
 */
export const LevelGauge: React.FC<LevelGaugeProps> = ({
  display,
  tone,
  label,
  size,
  className,
}) => {
  if (display.kind === 'bar') {
    return (
      <Meter
        value={display.fill}
        tone={tone}
        size={size}
        label={label}
        className={className}
      />
    );
  }
  if (display.kind === 'segments') {
    return (
      <SegmentMeter
        lit={display.lit}
        of={display.of}
        weights={display.weights}
        tone={tone}
        size={size}
        label={label}
        className={className}
      />
    );
  }
  return null;
};

interface SignalGaugeProps {
  /** The signal's metric key, used to score each half of a split gauge. */
  signalKey: string;
  display: SignalDisplay;
  tone: MeterTone;
  label: string;
  /** Readings are last-known, so no gauge draws a fill. */
  stale?: boolean;
}

/**
 * Draws whichever gauge a signal declared.
 *
 * The card never asks what kind of device it is looking at. It asks the signal
 * how it can be drawn, which is what lets one card serve a fountain, a feeder
 * and a litterbox without branching on any of them.
 */
export const SignalGauge: React.FC<SignalGaugeProps> = ({
  signalKey,
  display,
  tone,
  label,
  stale,
}) => {
  const { t } = useTranslation();
  const effectiveTone: MeterTone = stale ? 'stale' : tone;
  const splitCell = (half: SignalSplitCell): SplitMeterCell => {
    const cellLabel = t(half.label_key);
    const halfTone = cellTone(signalKey, half, stale, effectiveTone);
    return {
      label: cellLabel,
      value: <SignalValue value={half.value} stale={stale} />,
      tone: halfTone,
      gauge: (
        <LevelGauge
          display={stale ? emptied(half.display) : half.display}
          tone={halfTone}
          label={cellLabel}
        />
      ),
    };
  };

  switch (display.kind) {
    case 'bar':
    case 'segments':
      return (
        <LevelGauge
          display={stale ? emptied(display) : display}
          tone={effectiveTone}
          label={label}
        />
      );

    case 'pips':
      return (
        <DepositPips
          pips={stale ? [] : display.pips}
          of={display.of}
          label={label}
          valueText={t('devices.signals.units.deposits', {
            count: display.pips.length,
          })}
        />
      );

    case 'split': {
      const [first, second] = display.cells;
      if (!first || !second) return null;
      return <SplitMeter cells={[splitCell(first), splitCell(second)]} />;
    }

    case 'none':
      /* An empty track. A device with nothing to draw still holds the slot, so
       * cards in a grid keep their rows aligned. */
      return <Meter value={0} tone="stale" label={label} />;
  }
};
