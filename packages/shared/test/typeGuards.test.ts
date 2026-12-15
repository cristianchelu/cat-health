import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { getNumberValue, getStringValue, isRecord } from '../src/typeGuards.ts';

describe('typeGuards', () => {
  it('isRecord rejects primitives and arrays', () => {
    assert.equal(isRecord(null), false);
    assert.equal(isRecord([]), false);
    assert.equal(isRecord({ ok: true }), true);
  });

  it('getStringValue and getNumberValue narrow fields', () => {
    const record = { name: 'x', count: 3, bad: true };
    assert.equal(getStringValue(record, 'name'), 'x');
    assert.equal(getStringValue(record, 'count'), undefined);
    assert.equal(getNumberValue(record, 'count'), 3);
  });
});
