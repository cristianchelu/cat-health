import type { HistoryLine } from '../../database/types/EventHistoryTable.ts';
import {
  attributionColumns,
  type EventAttributionColumns,
} from '../../domain/eventAttribution.ts';

/** The part of a verdict resolving reads. */
export type Statement = Pick<HistoryLine, 'source' | 'result'>;

const UNRESOLVED = attributionColumns('unknown', null, null);

const latest = (
  statements: readonly Statement[],
  matches: (statement: Statement) => boolean,
) => statements.findLast(matches)?.result;

/** Whether a statement names the pets a weight fits. */
export const isWeightMatch = ({ source, result }: Statement): boolean =>
  source === 'server' && result.candidates !== undefined;

/**
 * Whether a statement is a recognizer naming a cause. One that looked and could
 * not tell is no reason to drop what an earlier look named.
 */
export const isRecognition = ({ source, result }: Statement): boolean =>
  source === 'recognizer' &&
  (result.caused_by !== undefined || (result.candidates ?? []).length > 0);

/** The pets the last weight match could not choose between; empty when it could. */
export function undecidedByWeight(
  statements: readonly Statement[],
): readonly number[] {
  const fits = latest(statements, isWeightMatch)?.candidates ?? [];
  return fits.length > 1 ? fits : [];
}

/**
 * Who it was: weight narrows, the camera chooses. A weight that fits one pet
 * is that pet. One that fits several leaves the choice among them to the
 * recognizer, and to nobody when it cannot tell either. Oldest statement first.
 */
export function resolveAttribution(
  statements: readonly Statement[],
): EventAttributionColumns {
  const fits = latest(statements, isWeightMatch)?.candidates ?? [];
  const [only] = fits;
  if (fits.length === 1) return attributionColumns('pet', only, 'weight');

  const seen = latest(statements, isRecognition);
  const named = seen?.candidates?.[0];
  if (named !== undefined) {
    return fits.length === 0 || fits.includes(named)
      ? attributionColumns('pet', named, 'recognizer')
      : UNRESOLVED;
  }
  // Something of a cat's weight was in the box, so it was not a vacuum.
  if (seen?.caused_by !== undefined && fits.length === 0) {
    return attributionColumns(seen.caused_by, null, 'recognizer');
  }
  return UNRESOLVED;
}
