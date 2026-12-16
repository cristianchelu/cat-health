import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { scoreDeviceSignal, type SignalDisplay } from 'shared';
import { DepositPips } from '@/components/ui/DepositPips';
import { Meter, type MeterTone } from '@/components/ui/Meter';
import { SegmentMeter } from '@/components/ui/SegmentMeter';
import { SplitMeter } from '@/components/ui/SplitMeter';
import { SignalValue } from '@/components/devices/SignalValue';

type LevelDisplay = Extract<SignalDisplay, { kind: 'bar' | 'segments' }>;

/** A level with nothing lit, for readings that are only last-known. */
const emptied = (display: LevelDisplay): LevelDisplay =>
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
  const cellTone = (fill: number): MeterTone =>
    scoreDeviceSignal({
      key: signalKey,
      severity: { kind: 'percent', value: fill * 100 },
    }).tone;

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

    case 'split':
      /* Each half is scored on its own: one empty bowl beside a full one is a
       * real alarm, and averaging the pair would hide it. */
      return (
        <SplitMeter
          cells={[
            {
              label: t(display.cells[0].label_key),
              value: (
                <SignalValue value={display.cells[0].value} stale={stale} />
              ),
              fill: stale ? 0 : display.cells[0].fill,
              tone: stale ? 'stale' : cellTone(display.cells[0].fill),
            },
            {
              label: t(display.cells[1].label_key),
              value: (
                <SignalValue value={display.cells[1].value} stale={stale} />
              ),
              fill: stale ? 0 : display.cells[1].fill,
              tone: stale ? 'stale' : cellTone(display.cells[1].fill),
            },
          ]}
        />
      );

    case 'none':
      /* An empty track. A device with nothing to draw still holds the slot, so
       * cards in a grid keep their rows aligned. */
      return <Meter value={0} tone="stale" label={label} />;
  }
};
