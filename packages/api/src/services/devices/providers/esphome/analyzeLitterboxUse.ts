import type { Database } from '../../../../database/index.ts';
import type { LitterboxUseEventData } from '../../../../domain/events.ts';
import type { Kysely } from 'kysely';

import {
  decodeLitterboxRawData,
  deriveLitterboxSampleRateHz,
  type LitterboxUseEliminationType,
} from 'shared';
import { referenceWeights } from '../../../pets/referenceWeights.ts';
import { scoreTrace, traceDataChanges } from '../../../litterbox/scoreTrace.ts';
import type { Answer } from '../../../history/changeEvent.ts';
import { persistedLitterboxSegments } from './persistedLitterboxSegments.ts';
import { determineEliminationType, type StateResult } from './StateAnalyzer.ts';

const NO_ELIMINATION_THRESHOLD = 10;

/**
 * An elimination was detected but almost nothing landed in the litter. A box
 * that does not weigh waste gives nothing to judge it by.
 */
export function isStraining(
  eliminationType: LitterboxUseEliminationType,
  eliminationWeightG: number | undefined,
): boolean {
  return (
    eliminationWeightG !== undefined &&
    eliminationType !== 'no_elimination' &&
    eliminationWeightG < NO_ELIMINATION_THRESHOLD
  );
}

/** Merge `StateAnalyzer` output into persisted litterbox visit `data` (segments, type, straining). */
export function mergeAnalyzerIntoLitterboxData(
  existing: LitterboxUseEventData,
  analysis: StateResult,
  sampleRateHz?: number,
): LitterboxUseEventData {
  const eliminationType = determineEliminationType(analysis.periods);
  const straining = isStraining(eliminationType, existing.elimination_weight);
  const segments = persistedLitterboxSegments(analysis.periods);

  return {
    ...existing,
    elimination_type: eliminationType,
    straining,
    segments,
    ...(sampleRateHz !== undefined ? { sample_rate_hz: sampleRateHz } : {}),
  };
}

/**
 * Runs `StateAnalyzer` over a stored visit with the same pet weights as device
 * ingest. It says what the visit was and leaves out who, which this run does
 * not judge. `answer` is that for the visit's history, and `trace` the part
 * that describes the trace, whatever a person decided about the visit.
 */
export async function analyzeStoredVisit(
  db: Kysely<Database>,
  visit: { timestamp: Date; raw_data: Buffer | null; duration: number },
): Promise<
  | {
      ok: true;
      answer: Answer;
      trace: Pick<LitterboxUseEventData, 'segments' | 'sample_rate_hz'>;
    }
  | { ok: false; error: 'no_raw_data' | 'decode_failed' }
> {
  const decoded = visit.raw_data
    ? decodeLitterboxRawData(
        new Uint8Array(
          visit.raw_data.buffer,
          visit.raw_data.byteOffset,
          visit.raw_data.byteLength,
        ),
      )
    : null;
  const weights = decoded?.weights ?? null;
  if (!weights?.length) {
    return visit.raw_data && visit.raw_data.length > 0
      ? { ok: false, error: 'decode_failed' }
      : { ok: false, error: 'no_raw_data' };
  }

  const sampleRateHz = deriveLitterboxSampleRateHz(decoded, visit.duration);
  const { verdict } = scoreTrace(
    await referenceWeights(db, visit.timestamp),
    weights,
    sampleRateHz,
  );
  const { elimination_type, segments } = verdict.result;

  return {
    ok: true,
    answer: {
      ...verdict,
      result: {
        elimination_type,
        segments,
        changes: { data: traceDataChanges(verdict.result, sampleRateHz) },
      },
    },
    trace: { segments, sample_rate_hz: sampleRateHz },
  };
}
