import {
  EVENT_HISTORY_FACTS,
  type EventHistoryFact,
  type EventHistoryFactsDTO,
  type EventHistoryLineDTO,
} from 'shared';

/** The order facts are told in; a machine's headline is the first one it gave. */
const FACT_RANK: Record<EventHistoryFact, number> = {
  kind: 0,
  elimination_type: 1,
  food_g: 2,
  water_ml: 3,
  who: 4,
  food_id: 5,
  cat_weight_g: 6,
  waste_g: 7,
  straining: 8,
  time: 9,
  note: 10,
  reviewed: 11,
};
const FACT_ORDER = [...EVENT_HISTORY_FACTS].sort(
  (a, b) => FACT_RANK[a] - FACT_RANK[b],
);

const factsOf = (facts: EventHistoryFactsDTO): EventHistoryFact[] =>
  FACT_ORDER.filter((fact) => facts[fact] !== undefined);

export interface HistoryRow {
  /** Empty when the line gave no facts and its action is all there is to say. */
  headline: EventHistoryFact[];
  details: EventHistoryFact[];
  /** The facts whose old value it gives. */
  replaced: EventHistoryFact[];
  /** Not what the event shows. */
  isMuted: boolean;
}

/** Which facts of a line its row leads with, and which go under it. */
export function historyRow({
  action,
  said,
  was,
  unused,
  undone,
}: EventHistoryLineDTO): HistoryRow {
  const isMaintenance = said.kind === 'litterbox_maintenance';
  // Maintenance is always a person's doing, so naming one says nothing.
  const facts = factsOf(said).filter(
    (fact) => fact !== 'who' || !isMaintenance,
  );
  // An edit's facts are all news; a machine's are one reading and its circumstances.
  const headlineLength = action === 'edit' ? facts.length : 1;
  const headline = facts.slice(0, headlineLength);
  return {
    headline,
    details: facts.slice(headlineLength),
    replaced: factsOf(was),
    isMuted:
      undone ||
      action === 'failed' ||
      headline.some((fact) => unused.includes(fact)),
  };
}
