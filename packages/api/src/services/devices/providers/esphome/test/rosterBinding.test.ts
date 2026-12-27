import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import { ServiceArgType, type ServiceEntity } from 'esphome-client';

import { InvalidControlValueError } from '../../../control/composeControlSurface.ts';
import type { FacetCommand } from '../../../control/types.ts';
import { buildRosterBinding } from '../rosterBinding.ts';
import {
  buildUserActionBindings,
  type CallOutcome,
} from '../userActionControls.ts';

const getCats: ServiceEntity = {
  key: 10,
  name: 'get_cats',
  supportsResponse: 2,
  args: [],
};
const setCatWeight: ServiceEntity = {
  key: 11,
  name: 'set_cat_weight',
  supportsResponse: 100,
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

const answered = (data: string): CallOutcome => ({
  status: 'answered',
  result: { callId: 1, success: true, responseData: Buffer.from(data) },
});

const CATS = answered(
  JSON.stringify({
    match_tolerance: 0.1,
    cats: [
      { id: 1, name: 'Tigger', weight: 6.38199997 },
      { id: 3, name: 'Mitzi', weight: 0 },
    ],
  }),
);

const build = ({
  services = [getCats, setCatWeight, tare],
  outcome = CATS,
}: { services?: ServiceEntity[]; outcome?: CallOutcome } = {}) =>
  buildRosterBinding(services, async () => outcome);

describe('buildRosterBinding', () => {
  it('knows each cat by its name', async () => {
    const view = await build().roster?.read();

    assert.deepEqual(view?.remotePets, [
      { id: 'Tigger', name: 'Tigger' },
      { id: 'Mitzi', name: 'Mitzi' },
    ]);
  });

  it('reads each weight in grams, and an unset one as none', async () => {
    const view = await build().roster?.read();

    assert.deepEqual(
      view?.facets.weight?.observed,
      new Map([
        ['Tigger', 6382],
        ['Mitzi', null],
      ]),
    );
  });

  it('takes how closely the box tells cats apart from the box', async () => {
    const view = await build().roster?.read();

    assert.equal(view?.facets.weight?.descriptor.match_tolerance, 0.1);
  });

  it('has no roster to show when the box does not answer', async () => {
    const { roster } = build({ outcome: { status: 'timeout' } });

    assert.equal(await roster?.read(), null);
  });

  for (const [what, data] of [
    ['is not JSON', 'cats'],
    [
      'lists a cat without an id',
      '{"match_tolerance":0.1,"cats":[{"name":"Tigger","weight":4}]}',
    ],
    ['is empty', ''],
  ]) {
    it(`has no roster to show when the answer ${what}`, async (t) => {
      t.mock.method(console, 'warn', mock.fn());
      const { roster } = build({ outcome: answered(data) });

      assert.equal(await roster?.read(), null);
    });
  }

  it('takes both actions off the plain ones', () => {
    const { claimed } = build();

    assert.deepEqual(
      buildUserActionBindings([getCats, setCatWeight, tare], claimed).map(
        (binding) => binding.key,
      ),
      ['dev:action.calibration_tare'],
    );
  });

  const weightOf = (
    externalPetId: string,
    value: number | null,
  ): FacetCommand => ({ kind: 'facet', facet: 'weight', externalPetId, value });

  it('writes a weight as the cat’s number and kilograms', async () => {
    const { roster } = build();
    await roster?.read();

    assert.deepEqual(roster?.encode(weightOf('Mitzi', 4310)), [
      {
        type: 'action',
        name: 'set_cat_weight',
        args: [{ intValue: 3 }, { floatValue: 4.31 }],
      },
    ]);
  });

  it('clears a weight by writing zero', async () => {
    const { roster } = build();
    await roster?.read();

    const [write] = roster?.encode(weightOf('Mitzi', null)) ?? [];

    assert.deepEqual(write?.args, [{ intValue: 3 }, { floatValue: 0 }]);
  });

  it('follows a cat the firmware lists in another place', async () => {
    const { roster } = build({
      outcome: answered(
        '{"match_tolerance":0.1,"cats":[{"id":1,"name":"Mitzi","weight":4},{"id":2,"name":"Tigger","weight":6}]}',
      ),
    });
    await roster?.read();

    const [write] = roster?.encode(weightOf('Tigger', 6400)) ?? [];

    assert.deepEqual(write?.args, [{ intValue: 2 }, { floatValue: 6.4 }]);
  });

  it('refuses to write for a cat the firmware does not list', async () => {
    const { roster } = build();
    await roster?.read();

    assert.throws(
      () => roster?.encode(weightOf('Shadow', 4000)),
      InvalidControlValueError,
    );
  });

  for (const [what, services] of [
    ['has no get_cats', [setCatWeight, tare]],
    [
      'does not answer set_cat_weight',
      [getCats, { ...setCatWeight, supportsResponse: 0 }],
    ],
    [
      'takes other arguments in set_cat_weight',
      [
        getCats,
        { ...setCatWeight, args: [{ name: 'cat', type: ServiceArgType.INT }] },
      ],
    ],
  ] satisfies [string, ServiceEntity[]][]) {
    it(`offers no roster when the firmware ${what}`, () => {
      const { roster, claimed } = build({ services });

      assert.equal(roster, undefined);
      assert.equal(claimed.size, 0);
    });
  }
});
