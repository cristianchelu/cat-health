import {
  determineEliminationType,
  StateAnalyzer,
  type StateResult,
} from '../devices/providers/esphome/StateAnalyzer.ts';
import { persistedLitterboxSegments } from '../devices/providers/esphome/persistedLitterboxSegments.ts';
import { petsTooCloseToCall } from '../pets/weightMatch.ts';
import type { VerdictInput } from '../verdicts/eventVerdicts.ts';

/** Bumped whenever the same trace and reference weights can score differently. */
const TRACE_ANALYZER = 'state-analyzer 2026.12.22';

export interface TraceScore {
  analysis: StateResult;
  /** The pets the trace's weight fits; none when no pet was on the scale. */
  candidates: number[];
  verdict: VerdictInput;
}

/** Runs the server's analyzer over a visit's weight trace, against each pet's reference weight. */
export function scoreTrace(
  references: ReadonlyMap<number, number>,
  weightsG: number[],
  sampleRateHz: number,
): TraceScore {
  const pets = [...references].sort(([, a], [, b]) => a - b);
  const analysis = new StateAnalyzer(
    pets.map(([, weight]) => weight),
    sampleRateHz,
  ).processEvent(weightsG);

  const chosen = pets[analysis.detectedCatIndex]?.[0];
  const candidates =
    chosen === undefined
      ? []
      : analysis.catWeight > 0
        ? petsTooCloseToCall(references, chosen, analysis.catWeight)
        : [chosen];

  return {
    analysis,
    candidates,
    verdict: {
      source: 'server',
      analyzer: TRACE_ANALYZER,
      result: {
        candidates,
        ...(analysis.catWeight > 0
          ? { cat_weight_g: Math.round(analysis.catWeight) }
          : {}),
        elimination_type: determineEliminationType(analysis.periods),
        segments: persistedLitterboxSegments(analysis.periods),
      },
      inputs: { reference_weights: Object.fromEntries(references) },
    },
  };
}
