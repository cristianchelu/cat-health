import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { coarseFoodGroup } from '../../src/schemas/api/foods.ts';

describe('coarseFoodGroup', () => {
  it('buckets every catalog type, with drink counting as wet', () => {
    assert.equal(coarseFoodGroup('drink'), 'wet');
    assert.equal(coarseFoodGroup('complete_wet'), 'wet');
    assert.equal(coarseFoodGroup('complementary_wet'), 'wet');
    assert.equal(coarseFoodGroup('complete_dry'), 'dry');
    assert.equal(coarseFoodGroup('complementary_dry'), 'dry');
    assert.equal(coarseFoodGroup('treat'), 'treat');
  });
});
