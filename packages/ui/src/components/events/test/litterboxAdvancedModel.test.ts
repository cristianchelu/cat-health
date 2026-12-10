import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { LitterboxUseEventDataDTO } from 'shared';

import type { DecodedLitterboxRawData } from '../decodeLitterboxRawData.ts';
import { buildLitterboxAdvancedModel } from '../litterboxAdvancedModel.ts';

function visit(
  overrides: Partial<LitterboxUseEventDataDTO> = {},
): LitterboxUseEventDataDTO {
  return {
    type: 'litterbox_use',
    elimination_type: 'urination',
    elimination_weight: 30,
    duration: 10,
    ...overrides,
  };
}

function decoded(
  weights: number[],
  sampleOffsetsMs?: number[],
): DecodedLitterboxRawData {
  return { version: 2, startTime: null, context: {}, weights, sampleOffsetsMs };
}

/**
 * 81 samples 125 ms apart: ten seconds at 8 Hz. The cat's load is wild at the
 * edges of the eliminating period (samples 20-29 and 52-61) and settles to
 * 4398 / 4402 in between, so the settled middle has mean 4400 and σ 2.
 */
function eightHertzVisit(): number[] {
  const weights = new Array<number>(81).fill(4400);
  weights[0] = 0;
  weights[80] = 4410;
  for (let i = 20; i <= 29; i++) weights[i] = 9000;
  for (let i = 52; i <= 61; i++) weights[i] = 9000;
  for (let i = 30; i <= 51; i++) weights[i] = i % 2 === 0 ? 4398 : 4402;
  return weights;
}

const EIGHT_HZ_OFFSETS = Array.from({ length: 81 }, (_, i) => i * 125);

describe('buildLitterboxAdvancedModel', () => {
  const data = visit({
    segments: [
      { state: 'entering', start: 0, end: 19 },
      {
        state: 'eliminating',
        start: 20,
        end: 61,
        elimination_type: 'urination',
      },
      { state: 'unheard-of', start: 62, end: 80 },
    ],
  });
  const model = buildLitterboxAdvancedModel(
    data,
    decoded(eightHertzVisit(), EIGHT_HZ_OFFSETS),
  );

  it('takes the sample rate from the per-sample offsets, not the nominal 10 Hz', () => {
    assert.equal(model.sampleRateHz, 8);
  });

  it('reports the load at the first and last sample as start and end weight', () => {
    assert.equal(model.startWeight, 0);
    assert.equal(model.endWeight, 4410);
  });

  it('reports the visit duration in seconds', () => {
    assert.equal(model.durationSeconds, 10);
  });

  it('measures each period in seconds at the real sample rate', () => {
    assert.deepEqual(
      model.sections.map((section) => section.lengthSeconds),
      [19 / 8, 41 / 8, 18 / 8],
    );
  });

  it('gives an eliminating period the spread of its settled middle', () => {
    const eliminating = model.sections[1];
    assert.equal(eliminating.state, 'eliminating');
    assert.equal(eliminating.sigma, 2);
    assert.equal(eliminating.eliminationType, 'urination');
  });

  it('has no spread for periods too short to survive the edge trim', () => {
    assert.equal(model.sections[0].sigma, null);
    assert.equal(model.sections[2].sigma, null);
  });

  it('carries no elimination verdict on a period the analyzer did not judge', () => {
    assert.equal(model.sections[0].eliminationType, null);
  });

  it('draws a state it does not know as transparent, not as another state', () => {
    assert.equal(model.sections[2].color, 'transparent');
    assert.equal(model.bands[2].color, 'transparent');
  });

  it('keys each band by state and position so two periods of one state stay apart', () => {
    assert.deepEqual(
      model.bands.map((band) => [band.key, band.start, band.end]),
      [
        ['entering-0', 0, 19],
        ['eliminating-1', 20, 61],
        ['unheard-of-2', 62, 80],
      ],
    );
  });

  it('falls back to the visit duration for the rate when the blob has no offsets', () => {
    const weights = new Array<number>(51).fill(4400);
    const legacy = buildLitterboxAdvancedModel(
      visit({ duration: 5 }),
      decoded(weights),
    );
    assert.equal(legacy.sampleRateHz, 10);
  });

  it('derives the rate from the duration when it is not the nominal one', () => {
    const weights = new Array<number>(41).fill(4400);
    const slow = buildLitterboxAdvancedModel(
      visit({ duration: 10 }),
      decoded(weights),
    );
    assert.equal(slow.sampleRateHz, 4);
  });

  it('has no sections for a visit the analyzer never segmented', () => {
    const none = buildLitterboxAdvancedModel(
      visit({ segments: null }),
      decoded([4400, 4400]),
    );
    assert.deepEqual(none.sections, []);
    assert.deepEqual(none.bands, []);
  });

  it('has no start or end weight for a blob without samples', () => {
    const empty = buildLitterboxAdvancedModel(visit(), decoded([]));
    assert.equal(empty.startWeight, null);
    assert.equal(empty.endWeight, null);
  });

  it('reports a single sample as both start and end weight', () => {
    const single = buildLitterboxAdvancedModel(visit(), decoded([4321]));
    assert.equal(single.startWeight, 4321);
    assert.equal(single.endWeight, 4321);
  });
});
