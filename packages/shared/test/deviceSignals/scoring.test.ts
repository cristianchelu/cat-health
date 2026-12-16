import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKFILL_URGENCY,
  DEVICE_SIGNAL_KEYS,
  scoreDeviceSignal,
} from '../../src/deviceSignals/scoring.ts';

describe('water_freshness scoring (fraction of interval remaining)', () => {
  const freshness = (value: number) =>
    scoreDeviceSignal({
      key: DEVICE_SIGNAL_KEYS.WATER_FRESHNESS,
      severity: { kind: 'ratio', value },
    });

  it('is calm through most of the cycle', () => {
    assert.equal(freshness(1).tone, 'calm');
    assert.equal(freshness(0.5).tone, 'calm');
  });

  it('turns soon in the last fifth of the cycle', () => {
    assert.equal(freshness(0.2).tone, 'soon');
    assert.equal(freshness(0.05).tone, 'soon');
  });

  it('turns now at due and past it', () => {
    assert.equal(freshness(0).tone, 'now');
    assert.equal(freshness(-0.5).tone, 'now');
  });

  it('scores the same fraction identically whatever the cycle length', () => {
    // 6 hours into a 12-hour bowl cycle and 2.5 days into a 5-day fountain
    // cycle are both value 0.5: one curve, no per-device thresholds.
    assert.deepEqual(freshness(6 / 12), freshness(2.5 / 5));
  });
});

describe('storage scoring', () => {
  const storage = (value: number) =>
    scoreDeviceSignal({
      key: DEVICE_SIGNAL_KEYS.STORAGE,
      severity: { kind: 'percent', value },
    });

  it('stays calm on a full card', () => {
    assert.equal(storage(100).tone, 'calm');
  });

  it('never asks for attention', () => {
    assert.equal(storage(100).urgency, BACKFILL_URGENCY);
  });
});

describe('waste_since_scoop scoring (ratio against the scoop threshold)', () => {
  const waste = (value: number) =>
    scoreDeviceSignal({
      key: DEVICE_SIGNAL_KEYS.WASTE_SINCE_SCOOP,
      severity: { kind: 'ratio', value },
    });

  it('drops to the bottom of the scale on a scooped box', () => {
    assert.equal(waste(0).tone, 'calm');
    assert.equal(waste(0).urgency, 0);
  });

  it('leads the calm counters as soon as anything is in the box', () => {
    /* One deposit is a thing its owner deals with today; half a box of litter
     * and a deep clean weeks out are not. */
    const single = waste(0.05);
    assert.equal(single.tone, 'calm');
    assert.ok(
      single.urgency >
        scoreDeviceSignal({
          key: DEVICE_SIGNAL_KEYS.LITTER_REMAINING,
          severity: { kind: 'percent', value: 55 },
        }).urgency,
    );
    assert.ok(
      single.urgency >
        scoreDeviceSignal({
          key: DEVICE_SIGNAL_KEYS.DEEP_CLEAN,
          severity: { kind: 'days', value: 22 },
        }).urgency,
    );
  });

  it('still orders two dirty boxes by how dirty they are', () => {
    assert.ok(waste(0.7).urgency > waste(0.1).urgency);
  });

  it('warns only at the threshold the owner set', () => {
    assert.equal(waste(0.74).tone, 'calm');
    assert.equal(waste(0.75).tone, 'soon');
    assert.equal(waste(1).tone, 'now');
  });

  it('still ranks on presence with no threshold configured', () => {
    /* The box weighs what is in it on its own; only "is that too much" waits
     * on a number its owner types. So an unconfigured box ranks on the half
     * it knows and never leaves `calm`. */
    const unconfigured = scoreDeviceSignal({
      key: DEVICE_SIGNAL_KEYS.WASTE_SINCE_SCOOP,
      value: { kind: 'number', value: 51, unit: 'g' },
    });

    assert.equal(unconfigured.tone, 'calm');
    assert.equal(unconfigured.measured, true);
    assert.ok(
      unconfigured.urgency >
        scoreDeviceSignal({
          key: DEVICE_SIGNAL_KEYS.LITTER_REMAINING,
          severity: { kind: 'percent', value: 55 },
        }).urgency,
    );
  });

  it('backfills an unconfigured box with nothing in it', () => {
    const empty = scoreDeviceSignal({
      key: DEVICE_SIGNAL_KEYS.WASTE_SINCE_SCOOP,
      value: { kind: 'number', value: 0, unit: 'g' },
    });

    assert.equal(empty.urgency, BACKFILL_URGENCY);
    assert.equal(empty.measured, false);
  });
});

describe('a part replaced on its own cycle', () => {
  const left = (
    key:
      | typeof DEVICE_SIGNAL_KEYS.FILTER_LIFE
      | typeof DEVICE_SIGNAL_KEYS.DESICCANT,
    days: number,
    cycleDays: number,
  ) =>
    scoreDeviceSignal({
      key,
      severity: { kind: 'ratio', value: days / cycleDays },
    });

  it('warns in the last fifth of its cycle, however long the cycle is', () => {
    assert.equal(left(DEVICE_SIGNAL_KEYS.FILTER_LIFE, 30, 90).tone, 'calm');
    assert.equal(left(DEVICE_SIGNAL_KEYS.FILTER_LIFE, 15, 90).tone, 'soon');
    assert.equal(left(DEVICE_SIGNAL_KEYS.DESICCANT, 2, 14).tone, 'soon');
  });

  it('ranks a due filter above a due desiccant', () => {
    assert.ok(
      left(DEVICE_SIGNAL_KEYS.FILTER_LIFE, 0, 90).urgency >
        left(DEVICE_SIGNAL_KEYS.DESICCANT, 0, 14).urgency,
    );
  });
});

describe('desiccant scoring (days left on the vendor countdown)', () => {
  const desiccant = (value: number) =>
    scoreDeviceSignal({
      key: DEVICE_SIGNAL_KEYS.DESICCANT,
      severity: { kind: 'days', value },
    });

  it('is calm with more than three days left', () => {
    assert.equal(desiccant(10).tone, 'calm');
  });

  it('turns soon in the last three days', () => {
    assert.equal(desiccant(3).tone, 'soon');
  });

  it('turns now once due and while overdue', () => {
    assert.equal(desiccant(0).tone, 'now');
    assert.equal(desiccant(-58).tone, 'now');
  });
});

describe('stepped level scoring (the sensor’s own steps)', () => {
  /** Position from the empty step (0) to the full one (1). */
  const fill = (position: number) =>
    scoreDeviceSignal({
      key: DEVICE_SIGNAL_KEYS.FEEDER_FILL,
      severity: { kind: 'step', value: position },
    });

  it('is calm on the full step', () => {
    assert.equal(fill(1).tone, 'calm');
  });

  it('turns soon on a step between empty and full', () => {
    assert.equal(fill(0.5).tone, 'soon');
  });

  it('turns now on the empty step', () => {
    assert.equal(fill(0).tone, 'now');
  });

  it('ranks empty above low above full', () => {
    assert.ok(fill(0).urgency > fill(0.5).urgency);
    assert.ok(fill(0.5).urgency > fill(1).urgency);
  });
});

describe('drum liner scoring (days left on the vendor countdown)', () => {
  const liner = (value: number) =>
    scoreDeviceSignal({
      key: DEVICE_SIGNAL_KEYS.DRUM_LINER,
      severity: { kind: 'days', value },
    });

  it('is calm with more than three days left', () => {
    assert.equal(liner(20).tone, 'calm');
  });

  it('turns soon in the last three days', () => {
    assert.equal(liner(2).tone, 'soon');
  });

  it('turns now once due', () => {
    assert.equal(liner(0).tone, 'now');
  });
});

describe('device and door faults', () => {
  const fault = (key: string, value: number) =>
    scoreDeviceSignal({ key, severity: { kind: 'flag', value } });

  it('turns now when the device says it stopped working', () => {
    assert.equal(fault(DEVICE_SIGNAL_KEYS.DEVICE_FAULT, 1).tone, 'now');
  });

  it('turns now when the door reports an error', () => {
    assert.equal(fault(DEVICE_SIGNAL_KEYS.DOOR_FAULT, 1).tone, 'now');
  });

  it('ranks a stopped device above every other fault', () => {
    assert.ok(
      fault(DEVICE_SIGNAL_KEYS.DEVICE_FAULT, 1).urgency >
        fault(DEVICE_SIGNAL_KEYS.PUMP_FAULT, 1).urgency,
    );
  });
});
