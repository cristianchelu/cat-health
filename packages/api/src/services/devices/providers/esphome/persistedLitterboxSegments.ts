import type {
  LitterboxAnalysisStatePeriod,
  LitterboxUseEliminationType,
} from 'shared';

import type { StatePeriod } from './StateAnalyzer.ts';
import { URINATION_VARIANCE_THRESHOLD_G } from './StateAnalyzer.ts';

function eliminationTypeFromVariance(
  variance: number | undefined,
): 'urination' | 'defecation' | undefined {
  if (variance === undefined) return undefined;
  return variance < URINATION_VARIANCE_THRESHOLD_G ? 'urination' : 'defecation';
}

export function persistedLitterboxSegments(
  periods: StatePeriod[],
): LitterboxAnalysisStatePeriod[] {
  return periods.map((p) => {
    const row: LitterboxAnalysisStatePeriod = {
      state: p.state,
      start: p.start,
      end: p.end,
    };
    if (p.state === 'eliminating' && p.variance !== undefined) {
      const et = eliminationTypeFromVariance(p.variance);
      if (et !== undefined) {
        row.elimination_type = et;
      }
    }
    return row;
  });
}

/**
 * A visit's segments once the visit is said to be `type`, whatever the analyzer
 * took it for: its bouts are of that type, so trends count them as such. A
 * visit of both keeps the analyzer's word on which was which.
 */
export function segmentsAs(
  type: LitterboxUseEliminationType,
  segments: readonly LitterboxAnalysisStatePeriod[],
): LitterboxAnalysisStatePeriod[] {
  if (type === 'both') return [...segments];
  const isBoutType = type === 'urination' || type === 'defecation';
  return segments.map(({ state, start, end }) => ({
    state,
    start,
    end,
    ...(isBoutType && state === 'eliminating'
      ? { elimination_type: type }
      : {}),
  }));
}
