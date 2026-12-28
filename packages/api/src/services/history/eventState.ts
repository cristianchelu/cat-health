import { isDeepStrictEqual } from 'node:util';

import type { EventChanges } from '../../database/types/EventHistoryTable.ts';
import type { Event } from '../../database/types/EventTable.ts';
import { parseStoredEventData } from '../../database/types/storedEventData.ts';
import type { EventData } from '../../domain/events.ts';

/** The fields of an event its history covers, as they stand at one moment. */
export type EventState = Required<
  Pick<EventChanges, 'who' | 'when' | 'reviewed' | 'note' | 'cat_weight'>
> & { data: EventData };

/** The same, with `data` as the history keeps it: by key, not yet checked. */
export type FieldValues = Omit<EventState, 'data'> & {
  data: Record<string, unknown>;
};

/** `weight` is the measurement under a visit, when it has one. */
export function stateOf(
  row: Event,
  weight: Pick<Event, 'data' | 'human_reviewed'> | undefined,
): EventState {
  return {
    who: {
      pet_id: row.pet_id,
      caused_by: row.caused_by,
      attributed_by: row.attributed_by,
    },
    when: {
      timestamp: row.timestamp.toISOString(),
      precision: row.timestamp_precision,
    },
    reviewed: row.human_reviewed,
    note:
      row.note === null
        ? null
        : {
            text: row.note,
            written_at: row.note_updated_at?.toISOString() ?? null,
          },
    data: row.data,
    cat_weight:
      weight?.data.type === 'weight_measurement'
        ? { grams: weight.data.weight, reviewed: weight.human_reviewed }
        : null,
  };
}

/** The fields that differ, with their values in `after`. */
export function changesBetween(
  before: FieldValues,
  after: FieldValues,
): EventChanges {
  const changes: EventChanges = {};
  if (!isDeepStrictEqual(before.who, after.who)) changes.who = after.who;
  if (!isDeepStrictEqual(before.when, after.when)) changes.when = after.when;
  if (before.reviewed !== after.reviewed) changes.reviewed = after.reviewed;
  if (!isDeepStrictEqual(before.note, after.note)) changes.note = after.note;
  if (!isDeepStrictEqual(before.cat_weight, after.cat_weight)) {
    changes.cat_weight = after.cat_weight;
  }

  const old = new Map(presentEntries(before.data));
  const now = new Map(presentEntries(after.data));
  const set = [...now].filter(
    ([key, value]) => !old.has(key) || !isDeepStrictEqual(old.get(key), value),
  );
  if (set.length > 0) changes.data = Object.fromEntries(set);
  const removed = [...old.keys()].filter((key) => !now.has(key));
  if (removed.length > 0) changes.data_removed = removed;
  return changes;
}

/** An undefined value is an absent key once stored. */
const presentEntries = (data: Record<string, unknown>): [string, unknown][] =>
  Object.entries(data).filter(([, value]) => value !== undefined);

export function mergeChanges(
  fields: FieldValues,
  { data = {}, data_removed = [], ...changed }: EventChanges,
): FieldValues {
  return {
    ...fields,
    ...changed,
    data: Object.fromEntries(
      Object.entries({ ...fields.data, ...data }).filter(
        ([key]) => !data_removed.includes(key),
      ),
    ),
  };
}

/** `mergeChanges` onto an event as it stands, refusing a result no event can hold. */
export function applyChanges(
  state: EventState,
  changes: EventChanges,
): EventState {
  const { data: merged, ...fields } = mergeChanges(state, changes);
  if (changes.data === undefined && changes.data_removed === undefined) {
    return { ...fields, data: state.data };
  }
  const data = parseStoredEventData(merged);
  if (!data) {
    throw new Error(`Changes to a ${state.data.type} event leave it invalid`);
  }
  return { ...fields, data };
}
