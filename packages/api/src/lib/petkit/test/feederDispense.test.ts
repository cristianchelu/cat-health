import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { FeederRecordItemWire } from '../responseSchemas.ts';
import {
  readFeederRecords,
  type FeederDispenseRecord,
} from '../types/feeder.ts';

const DAY = 20261210;
const EIGHT_AM = 8 * 3600;

function normalizeOne(
  item: FeederRecordItemWire,
  deviceType: string,
  timeZone = 'UTC',
): FeederDispenseRecord {
  const [record] = readFeederRecords(
    { feed: [{ day: DAY, items: [item] }] },
    'records',
    () => assert.fail('the item should pass its check'),
    { deviceType, timeZone },
  ).dispenseRecords;
  assert.ok(record);
  return record;
}

describe('feed outcome on D1 and Mini', () => {
  it('counts a feed with a completedAt and no error code as dispensed', () => {
    const record = normalizeOne(
      {
        src: 1,
        time: EIGHT_AM,
        state: { errCode: '', completedAt: 1765353600 },
      },
      'feedermini',
    );
    assert.equal(record.outcome, 'dispensed');
  });

  it('counts a button feed without a completedAt as dispensed', () => {
    const record = normalizeOne(
      { src: 4, time: EIGHT_AM, state: { errCode: '', realAmount: 10 } },
      'feeder',
    );
    assert.equal(record.outcome, 'dispensed');
  });

  it('counts a feed with an error code as failed', () => {
    const record = normalizeOne(
      {
        src: 1,
        time: EIGHT_AM,
        state: { errCode: 'em-1', completedAt: 1765353600 },
      },
      'feeder',
    );
    assert.equal(record.outcome, 'failed');
  });

  it('leaves a plan feed without a completedAt pending', () => {
    const record = normalizeOne(
      { src: 1, time: EIGHT_AM, state: { errCode: '' } },
      'feeder',
    );
    assert.equal(record.outcome, 'pending');
  });
});

describe('feed outcome on result-reporting feeders', () => {
  it('counts a dispensed result that moved food as dispensed', () => {
    const record = normalizeOne(
      { src: 1, time: EIGHT_AM, state: { result: 0, realAmount: 15 } },
      'd4',
    );
    assert.equal(record.outcome, 'dispensed');
  });

  it('counts a dispensed result that moved no food as failed', () => {
    const record = normalizeOne(
      { src: 1, time: EIGHT_AM, state: { result: 0, realAmount: 0 } },
      'd4',
    );
    assert.equal(record.outcome, 'failed');
  });

  it('counts result 7 as skipped', () => {
    const record = normalizeOne(
      { src: 1, time: EIGHT_AM, state: { result: 7, realAmount: 0 } },
      'd4',
    );
    assert.equal(record.outcome, 'skipped');
  });

  it('counts the D3 surplus result as skipped', () => {
    const record = normalizeOne(
      { src: 1, time: EIGHT_AM, state: { result: 6, realAmount: 0 } },
      'd3',
    );
    assert.equal(record.outcome, 'skipped');
  });

  it('counts the D4sh surplus result as skipped', () => {
    const record = normalizeOne(
      { src: 1, time: EIGHT_AM, state: { result: 8, realAmount1: 0 } },
      'd4sh',
    );
    assert.equal(record.outcome, 'skipped');
  });

  it('counts the D4h surplus result as skipped', () => {
    const record = normalizeOne(
      { src: 1, time: EIGHT_AM, state: { result: 8, realAmount1: 0 } },
      'd4h',
    );
    assert.equal(record.outcome, 'skipped');
  });

  it('counts result 6 on a D4 as a dispense', () => {
    const record = normalizeOne(
      { src: 1, time: EIGHT_AM, state: { result: 6, realAmount: 20 } },
      'd4',
    );
    assert.equal(record.outcome, 'dispensed');
  });

  it('counts an unknown result as failed', () => {
    const record = normalizeOne(
      { src: 1, time: EIGHT_AM, state: { result: 3, realAmount: 20 } },
      'd4',
    );
    assert.equal(record.outcome, 'failed');
  });
});

describe('feed outcome from the item status', () => {
  it('counts a cancelled meal (status 1) as skipped', () => {
    const record = normalizeOne({ src: 1, time: EIGHT_AM, status: 1 }, 'd4');
    assert.equal(record.outcome, 'skipped');
  });

  it('leaves a meal that never started (status 2) unknown, not skipped', () => {
    const record = normalizeOne(
      { src: 1, time: EIGHT_AM, status: 2 },
      'feeder',
    );
    assert.equal(record.outcome, 'unknown');
  });

  it('leaves a meal being dispensed (status 3) pending', () => {
    const record = normalizeOne(
      {
        src: 1,
        time: EIGHT_AM,
        status: 3,
        state: { result: 0, realAmount: 5 },
      },
      'd4',
    );
    assert.equal(record.outcome, 'pending');
  });

  it('leaves a meal without a state pending', () => {
    const record = normalizeOne({ src: 1, time: EIGHT_AM, status: 0 }, 'd4');
    assert.equal(record.outcome, 'pending');
  });
});

describe('feed grams', () => {
  it('sums both hoppers of a dual-hopper feeder', () => {
    const record = normalizeOne(
      {
        src: 1,
        time: EIGHT_AM,
        amount1: 6,
        amount2: 4,
        state: { result: 0, realAmount1: 5, realAmount2: 4 },
      },
      'd4sh',
    );
    assert.equal(record.plannedAmount, 10);
    assert.equal(record.dispensedAmount, 9);
  });

  it('reads one hopper when the other is not reported', () => {
    const record = normalizeOne(
      {
        src: 1,
        time: EIGHT_AM,
        amount1: 6,
        state: { result: 0, realAmount1: 5 },
      },
      'd4s',
    );
    assert.equal(record.plannedAmount, 6);
    assert.equal(record.dispensedAmount, 5);
  });

  it('reports no grams when no amount field is present', () => {
    const record = normalizeOne({ src: 1, time: EIGHT_AM }, 'd4');
    assert.equal(record.plannedAmount, null);
    assert.equal(record.dispensedAmount, null);
  });
});

describe('feed time', () => {
  it('prefers the state completedAt', () => {
    const record = normalizeOne(
      {
        src: 1,
        time: EIGHT_AM,
        timestamp: 1765353000,
        state: { result: 0, realAmount: 5, completedAt: '1765353630' },
      },
      'd4',
    );
    assert.equal(record.dispensedAt, 1765353630);
  });

  it('falls back to the record timestamp', () => {
    const record = normalizeOne(
      { src: 4, time: EIGHT_AM, timestamp: 1765353000, state: { errCode: '' } },
      'feeder',
    );
    assert.equal(record.dispensedAt, 1765353000);
  });

  it('falls back to the time of day on the record day, in the account zone', () => {
    const record = normalizeOne(
      { src: 4, time: EIGHT_AM, state: { errCode: '' } },
      'feeder',
      'Europe/Bucharest',
    );
    // 2026-12-10 08:00 in Bucharest (UTC+2) is 06:00 UTC.
    assert.equal(record.dispensedAt, Date.UTC(2026, 11, 10, 6) / 1000);
  });
});
