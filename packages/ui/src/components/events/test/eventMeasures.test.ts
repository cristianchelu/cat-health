import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  FOOD_AMOUNT_RANGE_G,
  MeasureOutOfRangeError,
  WATER_AMOUNT_RANGE_ML,
  parseAmountInput,
  requireAmount,
} from '../eventMeasures.ts';

describe('parseAmountInput', () => {
  it('reads a decimal amount, ignoring surrounding whitespace', () => {
    assert.equal(parseAmountInput(' 42.5 '), 42.5);
  });

  it('has no blank state: empty and whitespace are not a number', () => {
    assert.equal(parseAmountInput(''), null);
    assert.equal(parseAmountInput('   '), null);
  });

  it('is not a number for text', () => {
    assert.equal(parseAmountInput('abc'), null);
  });

  it('keeps zero, which is a legal answer for a misread refill', () => {
    assert.equal(parseAmountInput('0'), 0);
  });

  it(
    'reads a decimal comma as the decimal it is',
    { todo: 'parseFloat stops at the comma, so "2,5" is silently read as 2' },
    () => {
      assert.equal(parseAmountInput('2,5'), 2.5);
    },
  );

  it(
    'refuses trailing text instead of reading the number in front of it',
    { todo: 'parseFloat accepts "12abc" as 12' },
    () => {
      assert.equal(parseAmountInput('12abc'), null);
    },
  );
});

describe('requireAmount', () => {
  it('returns an amount inside the window', () => {
    assert.equal(requireAmount('250', FOOD_AMOUNT_RANGE_G, 'food'), 250);
  });

  it('accepts both ends of the food window, 0 g and 1000 g', () => {
    assert.equal(requireAmount('0', FOOD_AMOUNT_RANGE_G, 'food'), 0);
    assert.equal(requireAmount('1000', FOOD_AMOUNT_RANGE_G, 'food'), 1000);
  });

  it('refuses food just over 1000 g', () => {
    assert.throws(
      () => requireAmount('1000.1', FOOD_AMOUNT_RANGE_G, 'food'),
      MeasureOutOfRangeError,
    );
  });

  it('accepts 2000 ml of water', () => {
    assert.equal(requireAmount('2000', WATER_AMOUNT_RANGE_ML, 'water'), 2000);
  });

  it('refuses 2001 ml of water', () => {
    assert.throws(
      () => requireAmount('2001', WATER_AMOUNT_RANGE_ML, 'water'),
      MeasureOutOfRangeError,
    );
  });

  it('refuses a negative amount', () => {
    assert.throws(
      () => requireAmount('-1', FOOD_AMOUNT_RANGE_G, 'food'),
      MeasureOutOfRangeError,
    );
  });

  it('names the field that was rejected', () => {
    assert.throws(
      () => requireAmount('', WATER_AMOUNT_RANGE_ML, 'water'),
      (error) =>
        error instanceof MeasureOutOfRangeError && error.measure === 'water',
    );
  });
});
