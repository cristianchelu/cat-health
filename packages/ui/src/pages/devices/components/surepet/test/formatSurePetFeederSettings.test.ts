import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import i18n from '@/i18n';
import {
  formatCloseDelay,
  formatFoodTypeSubtitle,
  formatTrainingMode,
  getBowlLabel,
} from '../formatSurePetFeederSettings.ts';

const t = i18n.getFixedT('en');

describe('formatTrainingMode', () => {
  it('names off and the four steps', () => {
    assert.deepEqual(
      [0, 1, 2, 3, 4].map((value) => formatTrainingMode(value, t)),
      ['Off', 'Step 1', 'Step 2', 'Step 3', 'Step 4'],
    );
  });

  it('shows a mode this app does not know with its number', () => {
    assert.equal(formatTrainingMode(7, t), 'Unknown (7)');
  });
});

describe('formatCloseDelay', () => {
  it('names the three delays the app’s own settings offer', () => {
    assert.deepEqual(
      [0, 4, 20].map((value) => formatCloseDelay(value, t)),
      ['Faster', 'Normal', 'Slower'],
    );
  });

  it('shows any other delay in seconds', () => {
    assert.equal(formatCloseDelay(12, t), '12 s');
  });
});

describe('getBowlLabel', () => {
  it('calls the only bowl of a large-bowl feeder just the bowl', () => {
    assert.equal(getBowlLabel({ position: 0 }, 0, 1, t), 'Bowl');
  });

  it('calls the two bowls of a small-bowl feeder left and right by position', () => {
    assert.equal(getBowlLabel({ position: 0 }, 0, 4, t), 'Left');
    assert.equal(getBowlLabel({ position: 1 }, 1, 4, t), 'Right');
  });

  it('goes by position rather than list order when the bowls arrive swapped', () => {
    assert.equal(getBowlLabel({ position: 1 }, 0, 4, t), 'Right');
  });

  it('falls back to list order when a small-bowl feeder sends no position', () => {
    assert.equal(getBowlLabel({}, 1, 4, t), 'Right');
  });

  it('numbers bowls from one on a feeder type it does not know', () => {
    assert.equal(getBowlLabel({ position: 0 }, 0, undefined, t), 'Bowl 1');
    assert.equal(getBowlLabel({ position: 1 }, 1, 9, t), 'Bowl 2');
  });

  it('numbers a small-bowl position beyond left and right', () => {
    assert.equal(getBowlLabel({ position: 2 }, 2, 4, t), 'Bowl 3');
  });
});

describe('formatFoodTypeSubtitle', () => {
  it('says wet food for the wet setting', () => {
    assert.equal(formatFoodTypeSubtitle(1, t), 'Wet food');
  });

  it('says dry food for the dry setting', () => {
    assert.equal(formatFoodTypeSubtitle(2, t), 'Dry food');
  });

  it('says nothing for a feeder that has not been told, or a setting it does not know', () => {
    assert.equal(formatFoodTypeSubtitle(undefined, t), undefined);
    assert.equal(formatFoodTypeSubtitle(3, t), undefined);
  });
});
