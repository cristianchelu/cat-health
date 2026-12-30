import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addDays, addHours } from 'date-fns';

import {
  suddenWeightChange,
  type EventWeighIn,
} from '../suddenWeightChange.ts';

const START = new Date('2026-03-01T09:00:00Z');

/** One weigh-in a day at 09:00 UTC, numbered from 1; null is a day without one. */
function daily(...grams: (number | null)[]): EventWeighIn[] {
  return grams.flatMap((weight, day) =>
    weight === null
      ? []
      : [{ eventId: day + 1, at: addDays(START, day), grams: weight }],
  );
}

const changeIn = (
  weighIns: EventWeighIn[],
  { timezone = 'UTC', isKitten = false } = {},
) => suddenWeightChange({ weighIns, timezone, isKitten });

const steady = [5000, 5010, 4990, 5000, 5020, 4990, 5000];

describe('suddenWeightChange', () => {
  it('speaks on a single weigh-in 5 % down', () => {
    const loss = changeIn(daily(...steady, 4750));
    assert.deepEqual(loss, {
      eventId: 8,
      referenceG: 5010,
      since: addDays(START, 6),
    });
  });

  it('stays quiet just short of 5 %', () => {
    assert.equal(changeIn(daily(...steady, 4770)), null);
  });

  it('hears a steady fall over several days, from where it began', () => {
    const loss = changeIn(
      daily(5000, 5010, 5000, 4940, 4880, 4820, 4760, 4700),
    );
    assert.equal(loss?.since.getTime(), addDays(START, 2).getTime());
  });

  it('leaves a slow loss alone', () => {
    const slow = Array.from({ length: 15 }, (_, day) => 5000 - day * 28);
    assert.equal(changeIn(daily(...slow)), null);
  });

  it('is not raised by one heavy day beforehand', () => {
    assert.equal(
      changeIn(daily(5000, 5010, 5600, 5000, 5020, 4990, 5000, 4980)),
      null,
    );
  });

  it('is not raised by one heavy reading on an ordinary day', () => {
    const weighIns = daily(...steady, 4980);
    const heavy = [1, 2].map((day) => ({
      eventId: 100 + day,
      at: addHours(addDays(START, day), 1),
      grams: 6500,
    }));
    const again = [1, 2].map((day) => ({
      eventId: 200 + day,
      at: addHours(addDays(START, day), 2),
      grams: 5000,
    }));
    const all = [...weighIns, ...heavy, ...again].sort(
      (a, b) => a.at.getTime() - b.at.getTime(),
    );
    assert.equal(changeIn(all), null);
  });

  it('is over once she is weighed near her old weight again', () => {
    assert.equal(changeIn(daily(...steady, 4600, 4990)), null);
  });

  it('speaks on a single weigh-in 10 % up', () => {
    const change = changeIn(daily(...steady, 5500));
    assert.deepEqual(change, {
      eventId: 8,
      referenceG: 4990,
      since: addDays(START, 6),
    });
  });

  it('allows a gain that would be too much as a loss', () => {
    assert.equal(changeIn(daily(...steady, 5400)), null);
  });

  it('does not call weight regained after a dip a gain', () => {
    const dip = [4400, 4400, 4400, 4400, 4400, 4400, 4400];
    assert.equal(changeIn(daily(...steady, ...dip, 5000)), null);
  });

  it('lets a kitten gain, and still hears her lose', () => {
    const kitten = { isKitten: true };
    assert.equal(changeIn(daily(1000, 1020, 1040, 1060, 1200), kitten), null);
    assert.notEqual(changeIn(daily(1000, 1020, 1040, 1060, 950), kitten), null);
  });

  it('says nothing with fewer than three weighed days in the week before', () => {
    assert.equal(
      changeIn(daily(5000, null, null, null, null, null, 5000, 5000, 4500)),
      null,
    );
  });

  it('counts days in the household timezone', () => {
    // 23:30 and 00:30 in Bucharest: two days there, one in UTC.
    const at = (iso: string, grams: number, eventId: number) => ({
      eventId,
      at: new Date(iso),
      grams,
    });
    const weighIns = [
      at('2026-03-02T21:30:00Z', 5000, 1),
      at('2026-03-02T22:30:00Z', 5000, 2),
      at('2026-03-03T22:30:00Z', 5000, 3),
      at('2026-03-05T10:00:00Z', 4500, 4),
    ];
    assert.equal(changeIn(weighIns, { timezone: 'UTC' }), null);
    assert.equal(
      changeIn(weighIns, { timezone: 'Europe/Bucharest' })?.eventId,
      4,
    );
  });
});
