import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { WeightFacetDescriptor } from 'shared';

import type { FacetView } from '../../devices/control/types.ts';
import { weightFacet } from '../facets.ts';
import { planFacet, type PlanFacetInput } from '../planRoster.ts';

const descriptor: WeightFacetDescriptor = {
  facet: 'weight',
  match_tolerance: 0.1,
  resolution_g: 10,
  min_g: 500,
  max_g: 15_000,
};

const MITZI = 70001;
const PIXEL = 70002;

const view = (
  observed?: Record<string, number | null>,
): FacetView<'weight'> => ({
  descriptor,
  busy: false,
  ...(observed ? { observed: new Map(Object.entries(observed)) } : {}),
});

const plan = (overrides: Partial<PlanFacetInput<'weight'>>) =>
  planFacet<'weight'>({
    facet: weightFacet,
    view: view({ '1': 4300 }),
    remotePets: ['1', '2', '3', '4', '5'],
    links: [{ externalPetId: '1', petId: MITZI }],
    members: new Set([MITZI]),
    desired: new Map([[MITZI, 4300]]),
    ...overrides,
  });

const ops = (plans: ReturnType<typeof plan>) =>
  plans.map((entry) => [
    entry.externalPetId,
    entry.op,
    entry.op === 'hold' ? entry.reason : null,
  ]);

describe('planFacet', () => {
  it('sets a linked pet the device holds a different weight for', () => {
    const [entry] = plan({ view: view({ '1': 3900 }) });

    assert.equal(entry.op, 'set');
    assert.equal(entry.desired, 4300);
    assert.equal(entry.observed, 3900);
  });

  it('leaves a weight the device holds to within its resolution', () => {
    assert.deepEqual(ops(plan({ view: view({ '1': 4292 }) })), [
      ['1', 'in_sync', null],
    ]);
  });

  it('sets every linked pet when the device cannot report what it holds', () => {
    const [entry] = plan({ view: view() });

    assert.equal(entry.op, 'set');
    assert.equal('observed' in entry, false);
  });

  it('sets a pet the device holds nothing for', () => {
    assert.deepEqual(ops(plan({ view: view({ '1': null }) })), [
      ['1', 'set', null],
    ]);
  });

  it('clears a linked pet that is no longer on the roster', () => {
    const [entry] = plan({ members: new Set() });

    assert.equal(entry.op, 'clear');
    assert.equal(entry.desired, null);
  });

  it('leaves a pet off the roster that the device already holds nothing for', () => {
    assert.deepEqual(
      ops(plan({ members: new Set(), view: view({ '1': null }) })),
      [['1', 'in_sync', null]],
    );
  });

  it('holds a pet the record has no weight for yet', () => {
    assert.deepEqual(ops(plan({ desired: new Map() })), [
      ['1', 'hold', 'no_reading'],
    ]);
  });

  it('holds a weight the device cannot store', () => {
    assert.deepEqual(ops(plan({ desired: new Map([[MITZI, 40_000]]) })), [
      ['1', 'hold', 'out_of_range'],
    ]);
  });

  it('holds a link to a remote pet the device does not have', () => {
    assert.deepEqual(
      ops(plan({ links: [{ externalPetId: '9', petId: MITZI }] })),
      [['9', 'hold', 'not_on_device']],
    );
  });

  it('still sets two pets close enough to be mistaken, and names each to the other', () => {
    const entries = plan({
      view: view({ '1': 3900, '2': 3900 }),
      links: [
        { externalPetId: '1', petId: MITZI },
        { externalPetId: '2', petId: PIXEL },
      ],
      members: new Set([MITZI, PIXEL]),
      desired: new Map([
        [MITZI, 4300],
        [PIXEL, 4500],
      ]),
    });

    assert.deepEqual(
      entries.map((entry) => [entry.op, entry.closeTo]),
      [
        ['set', [PIXEL]],
        ['set', [MITZI]],
      ],
    );
  });

  it('names no close pet among those far enough apart', () => {
    const entries = plan({
      links: [
        { externalPetId: '1', petId: MITZI },
        { externalPetId: '2', petId: PIXEL },
      ],
      members: new Set([MITZI, PIXEL]),
      desired: new Map([
        [MITZI, 4300],
        [PIXEL, 5200],
      ]),
    });

    assert.deepEqual(
      entries.map((entry) => entry.closeTo),
      [[], []],
    );
  });
});
