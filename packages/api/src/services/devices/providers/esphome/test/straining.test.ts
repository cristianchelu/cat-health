import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { isStraining } from '../analyzeLitterboxUse.ts';

describe('isStraining', () => {
  it('calls an elimination that left almost nothing straining', () => {
    assert.equal(isStraining('urination', 1), true);
  });

  it('does not call a visit with no elimination straining', () => {
    assert.equal(isStraining('no_elimination', 1), false);
  });

  it('does not judge a visit whose waste was not weighed', () => {
    assert.equal(isStraining('urination', undefined), false);
  });
});
