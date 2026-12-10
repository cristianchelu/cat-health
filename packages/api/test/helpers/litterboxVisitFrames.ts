import assert from 'node:assert/strict';

import {
  decodeLitterboxRawData,
  decodeLitterboxVisitFrame,
  encodeLitterboxVisitFrame,
  type LitterboxVisitTrailer,
} from 'shared';

import { generateDemoVisit } from '../../src/scripts/seed-demo/generateVisit.ts';

export const VISIT_ID = 1_789_000_000;
export const CAT_G = 4200;

/** The demo generator's urination trace, as tared grams at 10 Hz. */
export function visitWeights(): number[] {
  const generated = generateDemoVisit(new Date(VISIT_ID * 1000), {
    eliminationType: 'urination',
    catWeightGrams: CAT_G,
    eliminationWeightGrams: 30,
    eliminationActiveSeconds: 12,
    straining: false,
    knownCatWeightsGrams: [CAT_G],
  });
  const decoded = decodeLitterboxRawData(generated.rawData);
  assert.ok(decoded);
  // The generator stops on the exit ramp; settle on the waste left behind.
  return [...decoded.weights, ...Array.from({ length: 20 }, () => 30)];
}

export function trailerFor(
  weights: number[],
  overrides: Partial<LitterboxVisitTrailer> = {},
): LitterboxVisitTrailer {
  const duration = Math.round(weights.length / 10);
  return {
    id: VISIT_ID,
    ended: VISIT_ID + duration,
    clock_valid: true,
    duration,
    samples: weights.length,
    stored: weights.length,
    long_enough: true,
    continued: false,
    drops: [],
    drops_overflow: false,
    zones: [[0, 0, 1]],
    visit: {
      cat_weight: CAT_G,
      waste_weight: 30,
      type: 'urination',
      cat: 0,
      periods: [
        ['entering', 0, 24, -1],
        ['eliminating', 25, 145, 2.5],
      ],
    },
    box: {
      kind: 'none',
      level: 0,
      added: 0,
      box: 0,
      zero_valid: false,
      zero: 0,
      absent: false,
      scooped: false,
    },
    config: {
      cat_weights: [CAT_G / 1000, 0, 0, 0, 0],
      sd_threshold: 4,
      tare: 1.5,
      auto_tare: 0,
      spike: 0.5,
      vibration: 0.02,
      activity_off: 4,
      timeout: 120,
      box: {
        box_g: 1500,
        off_tol: 100,
        empty_tol: 150,
        lift: 1000,
        return_tol: 100,
        top_up_min: 300,
        scoop_min: 20,
        scoop_min_s: 5,
        settle_s: 30,
      },
    },
    fw: { project: 'CristianChelu.LitterboxMonitor', version: 'esp32s3.hx711' },
    ...overrides,
  };
}

/** A device frame whose codes are the weights rounded to the gram. */
export function frameFor(
  weights: number[],
  overrides: Partial<LitterboxVisitTrailer> = {},
) {
  const bytes = encodeLitterboxVisitFrame(
    weights.map((w) => Math.round(w)),
    trailerFor(weights, overrides),
  );
  const decoded = decodeLitterboxVisitFrame(bytes);
  assert.ok(decoded.ok);
  return { bytes, frame: decoded.frame };
}
