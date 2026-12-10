import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  formatTimezoneLabel,
  getTimezoneSelectOptions,
  timezoneApiValueToSelect,
  timezoneSelectValueToApi,
} from '../timezones.ts';

describe('formatTimezoneLabel', () => {
  it('shows Bucharest two hours ahead of UTC in winter', () => {
    const january = new Date(Date.UTC(2027, 0, 15, 12));
    assert.equal(
      formatTimezoneLabel('Europe/Bucharest', january),
      'Europe/Bucharest (GMT+2)',
    );
  });

  it('shows Bucharest three hours ahead in summer', () => {
    const july = new Date(Date.UTC(2027, 6, 15, 12));
    assert.equal(
      formatTimezoneLabel('Europe/Bucharest', july),
      'Europe/Bucharest (GMT+3)',
    );
  });

  it('switches to summer offset at the 2027 spring change, 01:00 UTC on 28 March', () => {
    const before = new Date(Date.UTC(2027, 2, 28, 0, 59));
    const after = new Date(Date.UTC(2027, 2, 28, 1, 0));
    assert.equal(
      formatTimezoneLabel('Europe/Bucharest', before),
      'Europe/Bucharest (GMT+2)',
    );
    assert.equal(
      formatTimezoneLabel('Europe/Bucharest', after),
      'Europe/Bucharest (GMT+3)',
    );
  });

  it('shows a half-hour offset with its minutes', () => {
    const january = new Date(Date.UTC(2027, 0, 15, 12));
    assert.equal(
      formatTimezoneLabel('Asia/Calcutta', january),
      'Asia/Calcutta (GMT+5:30)',
    );
  });

  it('is just the name for a zone Intl does not know', () => {
    assert.equal(formatTimezoneLabel('Mars/Olympus_Mons'), 'Mars/Olympus_Mons');
  });
});

describe('getTimezoneSelectOptions', () => {
  const options = getTimezoneSelectOptions();
  const indexOf = (zone: string) =>
    options.findIndex((option) => option.value === zone);

  it('offers following the system clock first, as the empty value', () => {
    assert.equal(options[0].value, '');
  });

  it('lists zones from west to east', () => {
    assert.ok(indexOf('America/Halifax') < indexOf('Europe/Bucharest'));
    assert.ok(indexOf('Europe/Bucharest') < indexOf('Asia/Karachi'));
  });

  it('places a half-hour zone between the whole-hour zones either side of it', () => {
    assert.ok(indexOf('Asia/Karachi') < indexOf('Asia/Calcutta'));
    assert.ok(indexOf('Asia/Calcutta') < indexOf('Asia/Katmandu'));
    assert.ok(indexOf('Asia/Katmandu') < indexOf('Asia/Dhaka'));
  });

  it('labels each zone with its current offset', () => {
    const bucharest = options.find(
      (option) => option.value === 'Europe/Bucharest',
    );
    assert.match(String(bucharest?.label), /^Europe\/Bucharest \(GMT\+[23]\)$/);
  });
});

describe('timezone select values', () => {
  it('stores the system option as no timezone', () => {
    assert.equal(timezoneSelectValueToApi(''), null);
  });

  it('stores a chosen zone as itself', () => {
    assert.equal(
      timezoneSelectValueToApi('Europe/Bucharest'),
      'Europe/Bucharest',
    );
  });

  it('shows no stored timezone as the system option', () => {
    assert.equal(timezoneApiValueToSelect(null), '');
  });

  it('shows a stored zone as itself', () => {
    assert.equal(
      timezoneApiValueToSelect('Europe/Bucharest'),
      'Europe/Bucharest',
    );
  });
});
