import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  eventTimeDraftOf,
  sameEventTime,
  statedTimeOf,
} from '../eventTimeModel.ts';

const ZONE = 'Europe/Bucharest';

describe('eventTimeDraftOf', () => {
  it('reads an exact time in the regional zone', () => {
    assert.deepEqual(eventTimeDraftOf('2026-11-04T06:30:00.000Z', null, ZONE), {
      date: '2026-11-04',
      time: '08:30',
      precision: null,
    });
  });

  it('leaves the time of day empty for a day', () => {
    assert.deepEqual(
      eventTimeDraftOf('2026-11-04T10:00:00.000Z', 'day', ZONE),
      {
        date: '2026-11-04',
        time: '',
        precision: 'day',
      },
    );
  });
});

describe('statedTimeOf', () => {
  it('turns a date and time into the instant in the regional zone', () => {
    assert.deepEqual(
      statedTimeOf(
        { date: '2026-11-04', time: '08:30', precision: null },
        ZONE,
        '',
      ),
      { timestamp: '2026-11-04T06:30:00.000Z', timestamp_precision: null },
    );
  });

  it('places a day at its local noon', () => {
    assert.deepEqual(
      statedTimeOf(
        { date: '2026-11-04', time: '', precision: 'day' },
        ZONE,
        '',
      ),
      { timestamp: '2026-11-04T10:00:00.000Z', timestamp_precision: 'day' },
    );
  });

  it('has nothing to store for an exact time without its time of day', () => {
    assert.equal(
      statedTimeOf({ date: '2026-11-04', time: '', precision: null }, ZONE, ''),
      undefined,
    );
  });

  it('keeps the time it had for an unknown date', () => {
    assert.deepEqual(
      statedTimeOf(
        { date: '', time: '', precision: 'unknown' },
        ZONE,
        '2026-01-01T00:00:00.000Z',
      ),
      { timestamp: '2026-01-01T00:00:00.000Z', timestamp_precision: 'unknown' },
    );
  });
});

describe('sameEventTime', () => {
  it('tells a moved time from the stored one', () => {
    const stored = { date: '2026-11-04', time: '08:30', precision: null };
    assert.equal(sameEventTime(stored, { ...stored }), true);
    assert.equal(sameEventTime(stored, { ...stored, time: '09:00' }), false);
  });
});
