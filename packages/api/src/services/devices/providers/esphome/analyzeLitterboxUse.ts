import type { Database } from '../../../../database/index.ts';
import type { LitterboxUseEventData } from '../../../../domain/events.ts';
import type { Kysely } from 'kysely';

import {
  decodeLitterboxRawData,
  deriveLitterboxSampleRateHz,
  type LitterboxUseEliminationType,
} from 'shared';
import { referenceWeights } from '../../../pets/referenceWeights.ts';
import { persistedLitterboxSegments } from './persistedLitterboxSegments.ts';
import {
  StateAnalyzer,
  determineEliminationType,
  type StateResult,
} from './StateAnalyzer.ts';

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
 * Run `StateAnalyzer` with the same pet-weight context as device ingest; returns merged `data` for persistence.
 */
export async function computeLitterboxAnalysisData(
  db: Kysely<Database>,
  params: {
    timestamp: Date;
    raw_data: Buffer | null;
    existing: LitterboxUseEventData;
  },
): Promise<
  | { ok: true; data: LitterboxUseEventData }
  | { ok: false; error: 'no_raw_data' | 'decode_failed' }
> {
  const decoded = params.raw_data
    ? decodeLitterboxRawData(
        new Uint8Array(
          params.raw_data.buffer,
          params.raw_data.byteOffset,
          params.raw_data.byteLength,
        ),
      )
    : null;
  const weights = decoded?.weights ?? null;
  if (!weights?.length) {
    return params.raw_data && params.raw_data.length > 0
      ? { ok: false, error: 'decode_failed' }
      : { ok: false, error: 'no_raw_data' };
  }

  const knownWeights = Array.from(
    (await referenceWeights(db, params.timestamp)).values(),
  );
  const sampleRateHz = deriveLitterboxSampleRateHz(
    decoded,
    params.existing.duration,
  );
  const analyzer = new StateAnalyzer(knownWeights, sampleRateHz);
  const analysis = analyzer.processEvent(weights);

  return {
    ok: true,
    data: mergeAnalyzerIntoLitterboxData(
      params.existing,
      analysis,
      sampleRateHz,
    ),
  };
}
