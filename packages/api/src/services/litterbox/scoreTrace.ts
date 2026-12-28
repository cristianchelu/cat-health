import {
  determineEliminationType,
  StateAnalyzer,
  type StateResult,
} from '../devices/providers/esphome/StateAnalyzer.ts';
import { persistedLitterboxSegments } from '../devices/providers/esphome/persistedLitterboxSegments.ts';
import { petsTooCloseToCall } from '../pets/weightMatch.ts';
import type { VerdictResult } from '../../database/types/EventHistoryTable.ts';
import type { HistoryInput } from '../history/eventHistory.ts';

/** Bumped whenever the same trace and reference weights can score differently. */
const TRACE_ANALYZER = 'state-analyzer 2026.12.27';

export interface TraceScore {
  analysis: StateResult;
  /** The pets the trace's weight fits; none when no pet was on the scale. */
  candidates: number[];
  /** What the cat weighed, recognised or not; null when that was not measured. */
  catWeightG: number | null;
  verdict: HistoryInput;
}

/**
 * The trace of a cat no reference weight explains, such as one back from
 * months away, scored against the weight the trace itself settles at. Null
 * when it shows no elimination: a cat standing half in settles too.
 */
function scoreStranger(
  weightsG: number[],
  sampleRateHz: number,
): StateResult | null {
  // High enough to pass over the empty box and the steps in and out, low
  // enough to stay under the jolts of the cat moving.
  const plateau = weightsG.toSorted((a, b) => a - b)[
    Math.floor(weightsG.length * 0.85)
  ];
  if (plateau === undefined) return null;
  const analysis = new StateAnalyzer([plateau], sampleRateHz).processEvent(
    weightsG,
  );
  const eliminated = analysis.periods.some(
    ({ state }) => state === 'eliminating',
  );
  return eliminated ? analysis : null;
}

/** Runs the server's analyzer over a visit's weight trace, against each pet's reference weight. */
export function scoreTrace(
  references: ReadonlyMap<number, number>,
  weightsG: number[],
  sampleRateHz: number,
): TraceScore {
  const pets = [...references].sort(([, a], [, b]) => a - b);
  let analysis = new StateAnalyzer(
    pets.map(([, weight]) => weight),
    sampleRateHz,
  ).processEvent(weightsG);

  const chosen = pets[analysis.detectedCatIndex]?.[0];
  let candidates: number[] = [];
  if (chosen === undefined) {
    analysis = scoreStranger(weightsG, sampleRateHz) ?? analysis;
  } else if (analysis.catWeight > 0) {
    candidates = petsTooCloseToCall(references, chosen, analysis.catWeight);
  } else {
    candidates = [chosen];
  }

  const catWeightG =
    analysis.catWeight > 0 ? Math.round(analysis.catWeight) : null;

  return {
    analysis,
    candidates,
    catWeightG,
    verdict: {
      source: 'server',
      analyzer: TRACE_ANALYZER,
      result: {
        candidates,
        ...(catWeightG !== null ? { cat_weight_g: catWeightG } : {}),
        elimination_type: determineEliminationType(analysis.periods),
        segments: persistedLitterboxSegments(analysis.periods),
      },
      inputs: { reference_weights: Object.fromEntries(references) },
    },
  };
}

/** What a run of the analyzer makes of a stored visit's own data. */
export const traceDataChanges = (
  { elimination_type, segments }: VerdictResult,
  sampleRateHz: number,
): Record<string, unknown> => ({
  elimination_type,
  segments,
  sample_rate_hz: sampleRateHz,
});
