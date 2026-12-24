import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { VerdictResult } from '../../../database/types/EventVerdictTable.ts';
import { resolveAttribution, type Statement } from '../resolveVerdicts.ts';

const JAZZ = 1;
const LUNA = 2;
const HEAVY = 3;

const server = (result: VerdictResult): Statement => ({
  source: 'server',
  result,
});
const weightFits = (...candidates: number[]) => server({ candidates });
const cameraNames = (petId: number): Statement => ({
  source: 'recognizer',
  result: { candidates: [petId] },
});
const cameraSees = (caused_by: 'human' | 'robot_vacuum'): Statement => ({
  source: 'recognizer',
  result: { candidates: [], caused_by },
});

const NOBODY = { pet_id: null, caused_by: 'unknown', attributed_by: null };
const petBy = (pet_id: number, attributed_by: 'weight' | 'recognizer') => ({
  pet_id,
  caused_by: 'pet',
  attributed_by,
});

describe('resolveAttribution', () => {
  it('takes the one pet a weight fits', () => {
    assert.deepEqual(
      resolveAttribution([weightFits(JAZZ)]),
      petBy(JAZZ, 'weight'),
    );
  });

  it('lets the camera choose among pets a weight cannot tell apart', () => {
    assert.deepEqual(
      resolveAttribution([weightFits(JAZZ, LUNA), cameraNames(LUNA)]),
      petBy(LUNA, 'recognizer'),
    );
  });

  it('names nobody when neither can tell', () => {
    assert.deepEqual(resolveAttribution([weightFits(JAZZ, LUNA)]), NOBODY);
  });

  it('names nobody when the camera picks a pet the weight rules out', () => {
    assert.deepEqual(
      resolveAttribution([weightFits(JAZZ, LUNA), cameraNames(HEAVY)]),
      NOBODY,
    );
  });

  it('keeps the one pet a weight fits when the camera disagrees', () => {
    assert.deepEqual(
      resolveAttribution([weightFits(JAZZ), cameraNames(LUNA)]),
      petBy(JAZZ, 'weight'),
    );
  });

  it('takes the camera’s word where no weight fits', () => {
    assert.deepEqual(
      resolveAttribution([weightFits(), cameraNames(LUNA)]),
      petBy(LUNA, 'recognizer'),
    );
  });

  it('puts an unweighed event down to what the camera saw', () => {
    assert.deepEqual(resolveAttribution([cameraSees('robot_vacuum')]), {
      pet_id: null,
      caused_by: 'robot_vacuum',
      attributed_by: 'recognizer',
    });
  });

  it('does not blame a person for a visit that weighed as a cat', () => {
    assert.deepEqual(
      resolveAttribution([weightFits(JAZZ, LUNA), cameraSees('human')]),
      NOBODY,
    );
  });

  it('goes by the latest weight match, past verdicts that name no one', () => {
    assert.deepEqual(
      resolveAttribution([
        weightFits(JAZZ),
        weightFits(LUNA),
        server({ elimination_type: 'urination' }),
      ]),
      petBy(LUNA, 'weight'),
    );
  });
});
