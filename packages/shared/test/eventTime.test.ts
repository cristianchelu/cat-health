import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  allowsTimestampPrecision,
  isStatedTime,
  roughTimestamp,
} from '../src/eventTime.ts';

describe('roughTimestamp', () => {
  it('sits at noon in the zone it was stated in', () => {
    assert.equal(
      roughTimestamp('2026-11-04', 'Europe/Bucharest').toISOString(),
      '2026-11-04T10:00:00.000Z',
    );
  });

  it('follows summer time', () => {
    assert.equal(
      roughTimestamp('2026-07-04', 'Europe/Bucharest').toISOString(),
      '2026-07-04T09:00:00.000Z',
    );
  });

  it('handles zones behind UTC', () => {
    assert.equal(
      roughTimestamp('2026-01-15', 'America/Los_Angeles').toISOString(),
      '2026-01-15T20:00:00.000Z',
    );
  });

  it('keeps the calendar day when read eleven hours away', () => {
    const at = roughTimestamp('2026-03-01', 'UTC');
    const read = (timeZone: string) =>
      new Intl.DateTimeFormat('en-CA', { timeZone }).format(at);
    assert.equal(read('Pacific/Pago_Pago'), '2026-03-01');
    assert.equal(read('Asia/Magadan'), '2026-03-01');
  });
});

describe('allowsTimestampPrecision', () => {
  it('always allows an exact time', () => {
    assert.equal(allowsTimestampPrecision('pet_presence', null), true);
  });

  it('allows a day for a hand-logged meal', () => {
    assert.equal(allowsTimestampPrecision('food_intake', 'day'), true);
  });

  it('refuses a month for a type summed by day', () => {
    assert.equal(allowsTimestampPrecision('food_intake', 'month'), false);
  });

  it('refuses any rough time for presence', () => {
    assert.equal(allowsTimestampPrecision('pet_presence', 'day'), false);
  });
});

describe('isStatedTime', () => {
  it('is a hand log of a type a person times', () => {
    assert.equal(isStatedTime('weight_measurement', null), true);
  });

  it('is never a device reading', () => {
    assert.equal(isStatedTime('weight_measurement', 4), false);
  });

  it('is never a type nobody times by hand', () => {
    assert.equal(isStatedTime('pet_presence', null), false);
  });
});
