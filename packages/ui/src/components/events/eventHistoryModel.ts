import type { EventHistoryFact, EventHistoryLineDTO } from 'shared';

/** The order facts are told in; a machine's headline is the first one it gave. */
const FACT_ORDER = [
  'elimination_type',
  'food_g',
  'water_ml',
  'who',
  'food_id',
  'cat_weight_g',
  'waste_g',
  'straining',
  'time',
  'note',
  'reviewed',
] as const satisfies readonly EventHistoryFact[];

export interface HistoryRow {
  /** Empty when the line gave no facts and its action is all there is to say. */
  headline: EventHistoryFact[];
  details: EventHistoryFact[];
  /** Not what the event shows. */
  isMuted: boolean;
}

/** Which facts of a line its row leads with, and which go under it. */
export function historyRow({
  action,
  said,
  unused,
  undone,
}: EventHistoryLineDTO): HistoryRow {
  const facts = FACT_ORDER.filter((fact) => said[fact] !== undefined);
  // An edit's facts are all news; a machine's are one reading and its circumstances.
  const headlineLength = action === 'edit' ? facts.length : 1;
  const headline = facts.slice(0, headlineLength);
  return {
    headline,
    details: facts.slice(headlineLength),
    isMuted:
      undone ||
      action === 'failed' ||
      headline.some((fact) => unused.includes(fact)),
  };
}
