import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { targetSide, weightScale, weightTrendTone } from '../weightTrendModel';

const TARGET = 5000;

/** The arrow's tone for a cat going from one weight to another over `days`. */
function toneOf(from: number, to: number, target: number | null, days = 14) {
  const start = Date.UTC(2026, 0, 1);
  const at = (day: number) =>
    new Date(start + day * 24 * 60 * 60 * 1000).toISOString();
  return weightTrendTone(
    { weight: from, timestamp: at(0) },
    { weight: to, timestamp: at(days) },
    target === null ? null : targetSide(to, target),
  );
}

describe('targetSide', () => {
  it('counts a weight within 1% of the target as on it', () => {
    assert.equal(targetSide(5040, TARGET), 'on');
    assert.equal(targetSide(4960, TARGET), 'on');
  });

  it('tells over from under past that', () => {
    assert.equal(targetSide(5060, TARGET), 'over');
    assert.equal(targetSide(4940, TARGET), 'under');
  });
});

describe('weightTrendTone', () => {
  it('is good when she moves toward her target', () => {
    assert.equal(toneOf(6100, 6000, TARGET), 'good');
    assert.equal(toneOf(4000, 4100, TARGET), 'good');
  });

  it('warns when she moves away from it', () => {
    assert.equal(toneOf(6000, 6100, TARGET), 'warning');
    assert.equal(toneOf(4100, 4000, TARGET), 'warning');
  });

  it('is good when she holds her target, and neutral when she holds another weight', () => {
    assert.equal(toneOf(5000, 5010, TARGET), 'good');
    assert.equal(toneOf(6000, 6010, TARGET), 'neutral');
  });

  it('warns when she loses more than 2% a week, even toward her target', () => {
    assert.equal(toneOf(6300, 6000, TARGET), 'warning');
  });

  it('does not multiply a loss over a few days into a weekly rate', () => {
    assert.equal(toneOf(6090, 6000, TARGET, 2), 'good');
  });

  it('warns about any loss without a target', () => {
    assert.equal(toneOf(6100, 6000, null), 'warning');
    assert.equal(toneOf(6000, 6100, null), 'good');
  });
});

describe('weightScale', () => {
  const beyond = (weight: number) =>
    weightScale([weight], { weight: TARGET, side: targetSide(weight, TARGET) })
      .targetBeyond;

  it('says which way a target too far to draw lies', () => {
    assert.equal(beyond(6800), 'below');
    assert.equal(beyond(3400), 'above');
  });

  it('draws a target that is near enough', () => {
    assert.equal(beyond(5670), null);
    assert.equal(beyond(4680), null);
  });

  it("still draws it when one day says another cat's weight", () => {
    const scale = weightScale([5180, 5200, 6850, 5160, 5180], {
      weight: TARGET,
      side: 'over',
    });
    assert.equal(scale.targetBeyond, null);
  });
});
