import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  formatMeanG,
  formatSigmaG,
  trimmedSliceMeanSigma,
} from '../litterboxPeriodStats.ts';

/** Ten wild samples, the period's settled middle, ten wild samples. */
function period(middle: number[]): number[] {
  const edge = Array.from({ length: 10 }, (_, i) => (i % 2 ? 9000 : 0));
  return [...edge, ...middle, ...edge];
}

describe('trimmedSliceMeanSigma', () => {
  it('measures only what the period settled to, not its edges', () => {
    const weights = period([4400, 4400, 4400, 4400]);

    assert.deepEqual(trimmedSliceMeanSigma(weights, 0, weights.length - 1), {
      mean: 4400,
      sigma: 0,
    });
  });

  it('reports the spread of the settled samples', () => {
    const weights = period([4398, 4402, 4398, 4402]);

    assert.deepEqual(trimmedSliceMeanSigma(weights, 0, weights.length - 1), {
      mean: 4400,
      sigma: 2,
    });
  });

  it('measures a period that starts part-way through the visit', () => {
    const weights = [1, 1, 1, ...period([50, 70])];

    assert.deepEqual(trimmedSliceMeanSigma(weights, 3, weights.length - 1), {
      mean: 60,
      sigma: 10,
    });
  });

  it('has nothing to say once the trim leaves fewer than two samples', () => {
    const weights = period([4400]);

    assert.equal(trimmedSliceMeanSigma(weights, 0, weights.length - 1), null);
  });
});

describe('formatSigmaG', () => {
  it('keeps a decimal below 100 g', () => {
    assert.equal(formatSigmaG(12.34), '12.3');
  });

  it('drops the decimal from 100 g up', () => {
    assert.equal(formatSigmaG(123.4), '123');
  });

  it('prints nothing for a value that is not a number', () => {
    assert.equal(formatSigmaG(Number.NaN), '');
  });
});

describe('formatMeanG', () => {
  it('judges precision by size, whatever the sign', () => {
    assert.deepEqual(
      [formatMeanG(-123.4), formatMeanG(-12.34)],
      ['-123', '-12.3'],
    );
  });

  it('prints nothing for an infinite value', () => {
    assert.equal(formatMeanG(Number.POSITIVE_INFINITY), '');
  });
});
