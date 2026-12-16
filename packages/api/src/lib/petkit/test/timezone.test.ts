import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { getTimezoneOffsetHours } from '../utils/timezone.ts';

describe('getTimezoneOffsetHours', () => {
  // Mirror upstream `str(offset.total_seconds() / 3600)`: always at least one
  // decimal place. Use DST-free zones so the values are stable year-round.
  it('formats whole-hour offsets with a trailing .0', () => {
    assert.equal(getTimezoneOffsetHours('UTC'), '0.0');
    assert.equal(getTimezoneOffsetHours('Etc/GMT-2'), '2.0'); // Etc sign is inverted → +2
    assert.equal(getTimezoneOffsetHours('Etc/GMT+5'), '-5.0'); // → -5
  });

  it('preserves fractional offsets', () => {
    assert.equal(getTimezoneOffsetHours('Asia/Kolkata'), '5.5');
    assert.equal(getTimezoneOffsetHours('Asia/Kathmandu'), '5.75');
  });

  it('falls back to 0.0 for an invalid zone', () => {
    assert.equal(getTimezoneOffsetHours('Not/AZone'), '0.0');
  });
});
