import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ServiceArgType, type ServiceEntity } from 'esphome-client';

import { buildRosterBinding } from '../rosterBinding.ts';
import { buildUserActionBindings } from '../userActionControls.ts';

const setCatWeight: ServiceEntity = {
  key: 11,
  name: 'set_cat_weight',
  supportsResponse: 0,
  args: [
    { name: 'cat', type: ServiceArgType.INT },
    { name: 'weight', type: ServiceArgType.FLOAT },
  ],
};
const tare: ServiceEntity = {
  key: 12,
  name: 'calibration_tare',
  supportsResponse: 0,
  args: [],
};
const ACTIVITY_KEY = 21;
const entities = [
  { key: ACTIVITY_KEY, name: 'Activity', objectId: '' },
  { key: 22, name: 'Mitzi Weight', objectId: '' },
];

const build = (services: ServiceEntity[] = [setCatWeight, tare]) =>
  buildRosterBinding(services, entities);

describe('buildRosterBinding', () => {
  it('offers the five cat slots as remote pets holding a weight', () => {
    const { roster } = build();

    assert.deepEqual(roster?.remotePets(new Map()), ['1', '2', '3', '4', '5']);
    assert.equal(roster?.facets.weight?.descriptor(new Map()).facet, 'weight');
  });

  it('takes set_cat_weight off the plain actions', () => {
    const { claimed } = build();

    assert.deepEqual(
      buildUserActionBindings([setCatWeight, tare], claimed).map(
        (binding) => binding.key,
      ),
      ['dev:action.calibration_tare'],
    );
  });

  it('writes a weight as the slot index and kilograms', () => {
    const writes = build().roster?.facets.weight?.encode('2', 4310, new Map());

    assert.deepEqual(writes, [
      {
        type: 'action',
        name: 'set_cat_weight',
        args: [{ intValue: 2 }, { floatValue: 4.31 }],
      },
    ]);
  });

  it('clears a slot by writing zero', () => {
    const writes = build().roster?.facets.weight?.encode('5', null, new Map());

    assert.deepEqual(writes?.[0]?.args, [{ intValue: 5 }, { floatValue: 0 }]);
  });

  it('reports busy while a visit is in progress', () => {
    const weight = build().roster?.facets.weight;

    assert.equal(weight?.busy?.(new Map([[ACTIVITY_KEY, true]])), true);
    assert.equal(weight?.busy?.(new Map([[ACTIVITY_KEY, false]])), false);
  });

  it('cannot read back what the slots hold', () => {
    assert.equal(build().roster?.facets.weight?.observe, undefined);
  });

  it('offers no roster when the firmware has no set_cat_weight', () => {
    const { roster, claimed } = build([tare]);

    assert.equal(roster, undefined);
    assert.equal(claimed.size, 0);
  });

  it('offers no roster for a set_cat_weight taking other arguments', () => {
    const { roster } = build([
      { ...setCatWeight, args: [{ name: 'cat', type: ServiceArgType.INT }] },
    ]);

    assert.equal(roster, undefined);
  });
});
