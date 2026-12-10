import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { arrayMinMax, paddedRange, zeroAnchoredRange } from '../range.ts';

function approximately(
  actual: { min: number; max: number },
  expected: { min: number; max: number },
) {
  assert.ok(
    Math.abs(actual.min - expected.min) < 1e-9 &&
      Math.abs(actual.max - expected.max) < 1e-9,
    `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
  );
}

describe('arrayMinMax', () => {
  it('finds the extremes of a signal', () => {
    assert.deepEqual(arrayMinMax([3, -1, 7, 2]), { min: -1, max: 7 });
  });

  it('reads an empty signal as zero', () => {
    assert.deepEqual(arrayMinMax([]), { min: 0, max: 0 });
  });

  it('handles a trace far longer than the call stack can spread', () => {
    const samples = Array.from({ length: 500_000 }, (_, i) => i % 1000);

    assert.deepEqual(arrayMinMax(samples), { min: 0, max: 999 });
  });
});

describe('paddedRange', () => {
  it('pads a tenth of the range at each end', () => {
    approximately(paddedRange([10, 20]), { min: 9, max: 21 });
  });

  it('gives a flat trace a nominal range around its value', () => {
    approximately(paddedRange([5, 5, 5]), { min: 4.9, max: 5.1 });
  });
});

describe('zeroAnchoredRange', () => {
  it('rests the floor on zero for a series that never goes negative', () => {
    approximately(zeroAnchoredRange([1, 4]), { min: 0, max: 4.4 });
  });

  it('leaves room under a series that dips below zero', () => {
    approximately(zeroAnchoredRange([-2, 3]), { min: -2.5, max: 3.5 });
  });

  it('keeps a threshold on screen that the samples never reach', () => {
    approximately(zeroAnchoredRange([1, 4], [10]), { min: 0, max: 11 });
  });

  it('gives an all-zero series a nominal height', () => {
    approximately(zeroAnchoredRange([0, 0]), { min: 0, max: 0.1 });
  });
});
