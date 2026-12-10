import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { WaterIntakeEventDataDTO } from 'shared';

import { buildWaterAdvancedModel } from '../waterAdvancedModel.ts';

function drink(
  overrides: Partial<WaterIntakeEventDataDTO> = {},
): WaterIntakeEventDataDTO {
  return { type: 'water_intake', amount: 12, ...overrides };
}

/** Samples at 10 Hz: `count` of them, each `perSample` grams lighter than the last. */
function falling(from: number, perSample: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => from - perSample * (i + 1));
}

function flat(at: number, count: number): number[] {
  return new Array<number>(count).fill(at);
}

/*
 * A bowl losing 0.05 g per sample loses 0.5 g/s = 30 ml/min, a drink. Losing
 * 0.5 g per sample is 300 ml/min, far over the 90 ml/min a cat can lap.
 */
const DRINK_ONLY = [
  ...flat(500, 60),
  ...falling(500, 0.05, 150),
  ...flat(492.5, 60),
];
const SPILL_THEN_DRINK = [
  ...flat(600, 60),
  ...falling(600, 0.5, 60),
  ...flat(570, 60),
  ...falling(570, 0.05, 150),
  ...flat(562.5, 60),
];

function near(actual: number, expected: number, tolerance: number) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${actual} is not within ${tolerance} of ${expected}`,
  );
}

describe('buildWaterAdvancedModel', () => {
  describe('a drink with no spill', () => {
    const model = buildWaterAdvancedModel(drink(), DRINK_ONLY);

    it('averages the intake over the drinking period at about the rate the bowl emptied', () => {
      near(model.meanIntake, 30, 1.5);
    });

    it('rates the fastest lapping at the rate the bowl emptied', () => {
      near(model.peakIntake.value, 30, 1.5);
    });

    it('places the fastest lapping inside the stretch where the bowl was draining', () => {
      assert.ok(model.peakIntake.index >= 60);
      assert.ok(model.peakIntake.index < 210);
    });

    it('finds no excluded stretch and no spill band', () => {
      assert.deepEqual(model.peakExcluded, { value: 0, index: -1 });
      assert.deepEqual(model.spillBands, []);
    });

    it('keeps the 90 ml/min ceiling in the rate chart when the cat never reached it', () => {
      assert.equal(model.rateDomain.min, 0);
      near(model.rateDomain.max, 99, 1e-9);
    });
  });

  describe('a drink after a spill', () => {
    const model = buildWaterAdvancedModel(
      drink({ excluded_amount: 30 }),
      SPILL_THEN_DRINK,
    );

    it('draws one spill band around the stretch where 30 g left in six seconds', () => {
      assert.equal(model.spillBands.length, 1);
      const [band] = model.spillBands;
      assert.equal(band.key, 'spill-0');
      near(band.start, 60, 15);
      near(band.end, 120, 15);
    });

    it('names the fastest excluded stretch at about 300 ml/min, inside the spill', () => {
      near(model.peakExcluded.value, 300, 15);
      assert.ok(model.peakExcluded.index >= 60);
      assert.ok(model.peakExcluded.index <= 135);
    });

    it('leaves the spill out of the mean intake', () => {
      near(model.meanIntake, 30, 1.5);
    });

    it('leaves the spill out of the fastest lapping', () => {
      assert.ok(model.peakIntake.value < 90);
    });

    it('reports the excluded amount the event carries', () => {
      assert.equal(model.excludedMl, 30);
    });

    it('widens the rate chart to hold the spill, floored on zero', () => {
      assert.equal(model.rateDomain.min, 0);
      assert.ok(model.rateDomain.max > 300);
    });
  });

  describe('edges', () => {
    it('reads the drink duration from the event when it has one', () => {
      const model = buildWaterAdvancedModel(
        drink({ duration: 33 }),
        DRINK_ONLY,
      );
      assert.equal(model.durationSeconds, 33);
    });

    it('works out the duration from the sample count at 10 Hz when the event has none', () => {
      const model = buildWaterAdvancedModel(drink(), DRINK_ONLY);
      assert.equal(model.durationSeconds, 27);
    });

    it('reports first and last sample as start and end weight', () => {
      const model = buildWaterAdvancedModel(drink(), DRINK_ONLY);
      assert.equal(model.startWeight, 500);
      assert.equal(model.endWeight, 492.5);
    });

    it('is all zeros and nothing for an empty trace', () => {
      const model = buildWaterAdvancedModel(drink(), []);
      assert.deepEqual(model.periods, []);
      assert.deepEqual(model.rates, []);
      assert.equal(model.meanIntake, 0);
      assert.equal(model.startWeight, null);
      assert.equal(model.endWeight, null);
      assert.equal(model.durationSeconds, 0);
      assert.equal(model.excludedMl, 0);
    });

    it('has no rate for a single sample', () => {
      const model = buildWaterAdvancedModel(drink(), [480]);
      assert.deepEqual(model.rates, []);
      assert.equal(model.startWeight, 480);
      assert.equal(model.endWeight, 480);
      assert.equal(model.meanIntake, 0);
    });

    it('finds no drinking in a bowl that did not change', () => {
      const model = buildWaterAdvancedModel(drink(), flat(500, 100));
      assert.equal(model.meanIntake, 0);
      assert.deepEqual(model.peakIntake, { value: 0, index: -1 });
    });

    it('does not count a bowl being refilled as drinking', () => {
      const refill = [
        ...flat(400, 40),
        ...Array.from({ length: 60 }, (_, i) => 400 + 2 * i),
      ];
      const model = buildWaterAdvancedModel(drink(), refill);
      assert.equal(model.meanIntake, 0);
      assert.deepEqual(model.spillBands, []);
    });
  });
});
