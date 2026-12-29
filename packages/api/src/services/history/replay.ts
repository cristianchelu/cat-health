import type {
  EventChanges,
  HistoryLine,
} from '../../database/types/EventHistoryTable.ts';
import { parseStoredEventData } from '../../database/types/storedEventData.ts';
import {
  attributionColumns,
  type EventAttributionColumns,
  isNonPetCause,
  isResolvedCause,
} from '../../domain/eventAttribution.ts';
import type { LitterboxUseEventData } from '../../domain/events.ts';
import { isStraining } from '../devices/providers/esphome/analyzeLitterboxUse.ts';
import { segmentsAs } from '../devices/providers/esphome/persistedLitterboxSegments.ts';
import { isWhoAnswered } from '../events/personAnswers.ts';
import type { HistoryInput } from './eventHistory.ts';
import { type FieldValues, mergeChanges } from './eventState.ts';
import {
  isRecognition,
  isWeightMatch,
  resolveAttribution,
  type Statement,
} from './resolveWho.ts';

/** A stored line, or one about to be stored, which has no id yet. */
export type ReplayLine = HistoryLine | (HistoryInput & { id?: undefined });

/**
 * What a person may not have had in front of them when they reviewed the event:
 * a reading that arrives later still fills its gap.
 */
const LATE_READINGS: ReadonlySet<string> = new Set([
  'amount',
  'duration',
  'elimination_weight',
]);

/** A visit's segments, and the rate that turns their sample numbers into time. */
const SEGMENT_FIELDS: ReadonlySet<string> = new Set([
  'segments',
  'sample_rate_hz',
]);

/**
 * What a device said, kept beside what the event says. It is no reading a
 * person reviews, so a reviewed event still takes it.
 */
const DEVICE_VERDICT = 'device_verdict';

/**
 * An event's fields after every line of its history, oldest first, that has a
 * `first` line. A person's standing save wins over every machine, whichever
 * came last; among machines the latest answer counts. The answers from before
 * the `first` line are already in it, and only help to tell who it was.
 */
export function replay(
  history: readonly ReplayLine[],
  existingPets: ReadonlySet<number>,
): FieldValues {
  const { undone } = savesOf(history);
  const said: Statement[] = [];
  const held = new Set<string>();
  let fields: FieldValues | null = null;

  for (const line of history) {
    const { changes = {} } = line.result;
    if (line.action === 'first') {
      fields = firstFields(changes, existingPets);
      if (line.result.before_history) {
        for (const field of fieldsIn(changes)) held.add(field);
      }
    } else if (line.action === 'edit') {
      if (line.id !== undefined && undone.has(line.id)) continue;
      for (const field of fieldsIn(changes)) held.add(field);
      if (fields)
        fields = withKnownPet(mergeChanges(fields, changes), existingPets);
    } else if (line.action === 'answer') {
      said.push(withoutPetsGone(line, existingPets));
      if (fields) {
        const who = answeredWho(fields, changes.who, said);
        fields = mergeChanges(fields, {
          ...openChanges({ ...fields, who }, changes, held),
          who,
        });
        fields = withKnownPet(fields, existingPets);
      }
    }
  }
  if (!fields) throw new Error('Replayed a history that has no first line');
  return fields;
}

export interface Saves {
  /** The ids of the saves taken back. */
  undone: ReadonlySet<number>;
  /** The latest save that stands, which an undo takes back. */
  undoable: number | null;
  /** The save undone last, unless a new one followed. */
  redoable: number | null;
}

/** A person's saves on an event, by whether they stand. One from before the `first` line cannot be undone. */
export function savesOf(history: readonly ReplayLine[]): Saves {
  const undone = new Set<number>();
  const standing: number[] = [];
  let redoable: number[] = [];
  let hasFirst = false;

  for (const { action, id, target_id } of history) {
    if (action === 'first') hasFirst = true;
    if ((action === 'edit' || action === 'delete') && hasFirst) {
      if (id !== undefined) standing.push(id);
      redoable = [];
    }
    if (target_id == null) continue;
    if (action === 'undo') {
      standing.splice(standing.indexOf(target_id), 1);
      redoable.push(target_id);
      undone.add(target_id);
    }
    if (action === 'redo') {
      redoable.splice(redoable.indexOf(target_id), 1);
      standing.push(target_id);
      undone.delete(target_id);
    }
  }
  return {
    undone,
    undoable: standing.at(-1) ?? null,
    redoable: redoable.at(-1) ?? null,
  };
}

function firstFields(
  { who, when, reviewed, note, data, cat_weight }: EventChanges,
  existingPets: ReadonlySet<number>,
): FieldValues {
  if (!who || !when || !data || reviewed === undefined || note === undefined) {
    throw new Error('The first line of a history lacks a field');
  }
  return withKnownPet(
    { who, when, reviewed, note, data, cat_weight: cat_weight ?? null },
    existingPets,
  );
}

const CAT_WEIGHT = 'cat_weight';
const dataField = (key: string) => `data.${key}`;

/** The machine-writable fields a save decides; who it was is `isWhoAnswered`'s to tell. */
function fieldsIn(changes: EventChanges): string[] {
  return [
    ...Object.keys(changes.data ?? {}).map(dataField),
    ...(changes.data_removed ?? []).map(dataField),
    ...(changes.cat_weight !== undefined ? [CAT_WEIGHT] : []),
  ];
}

/** Who it was once a machine answered; `named` when it knows by itself, as a chip does. */
function answeredWho(
  { who, reviewed }: FieldValues,
  named: EventAttributionColumns | undefined,
  said: readonly Statement[],
): EventAttributionColumns {
  if (
    isWhoAnswered({
      attributed_by: who.attributed_by,
      human_reviewed: reviewed,
    })
  ) {
    return who;
  }
  if (named) return named;
  // One that only says what was left gives no reason to ask again who.
  if (said.at(-1)?.result.candidates === undefined) return who;
  if (isSettledElsewhere(who, said)) return who;
  return resolveAttribution(said);
}

/** The part of a machine's changes no person has decided. */
function openChanges(
  fields: FieldValues,
  { data = {}, cat_weight }: EventChanges,
  held: ReadonlySet<string>,
): EventChanges {
  // Nobody enters segments, so only a review keeps them, and only if there are any.
  const takesSegments =
    !fields.reviewed ||
    (fields.data.type === 'litterbox_use' && fields.data.segments == null);
  const isOpen = (key: string) => {
    if (SEGMENT_FIELDS.has(key)) return takesSegments;
    if (held.has(dataField(key))) return false;
    if (!fields.reviewed || key === DEVICE_VERDICT) return true;
    return LATE_READINGS.has(key) && fields.data[key] === undefined;
  };
  const openData = Object.fromEntries(
    Object.entries(data).filter(([key]) => isOpen(key)),
  );
  const open: EventChanges = {
    data: {
      ...openData,
      ...(isOpen('straining') ? strainingAfter(fields.data, openData) : {}),
      ...segmentsAfter(fields.data, openData, data.elimination_type),
    },
  };

  const weightDecided =
    fields.reviewed || held.has(CAT_WEIGHT) || fields.cat_weight?.reviewed;
  if (cat_weight !== undefined && !weightDecided) {
    // A cat was weighed even when the weight cannot say which.
    open.cat_weight = isNonPetCause(fields.who.caused_by) ? null : cat_weight;
  }
  return open;
}

/** Straining follows from the type and the waste, so it is told from the ones that stand. */
function strainingAfter(
  data: FieldValues['data'],
  changed: FieldValues['data'],
): { straining?: boolean } {
  if (!('elimination_type' in changed || 'elimination_weight' in changed)) {
    return {};
  }
  const visit = parseStoredEventData({ ...data, ...changed });
  if (visit?.type !== 'litterbox_use') return {};
  return {
    straining: isStraining(visit.elimination_type, visit.elimination_weight),
  };
}

/** New segments, by the visit's type where that is not the one `said` with them. */
function segmentsAfter(
  data: FieldValues['data'],
  changed: FieldValues['data'],
  said: unknown,
): Pick<LitterboxUseEventData, 'segments'> {
  if (!changed.segments || said === undefined) return {};
  const visit = parseStoredEventData({ ...data, ...changed });
  if (visit?.type !== 'litterbox_use' || !visit.segments) return {};
  if (visit.elimination_type === said) return {};
  return { segments: segmentsAs(visit.elimination_type, visit.segments) };
}

/** An event does not outlive its pet, but a history can name one deleted since. */
function withKnownPet(
  fields: FieldValues,
  existingPets: ReadonlySet<number>,
): FieldValues {
  const { pet_id } = fields.who;
  if (pet_id === null || existingPets.has(pet_id)) return fields;
  return { ...fields, who: attributionColumns('unknown', null, null) };
}

function withoutPetsGone(
  { source, result }: Statement,
  existingPets: ReadonlySet<number>,
): Statement {
  const candidates = result.candidates?.filter((id) => existingPets.has(id));
  return {
    source,
    result: { ...result, ...(candidates ? { candidates } : {}) },
  };
}

/**
 * Whether the event's cause is not for these statements to change: it was no
 * pet, or it rests on something else (a chip, a cloud's pick).
 */
function isSettledElsewhere(
  { caused_by, attributed_by }: EventAttributionColumns,
  said: readonly Statement[],
): boolean {
  if (!isResolvedCause(caused_by)) return false;
  if (isNonPetCause(caused_by)) return true;
  switch (attributed_by) {
    case 'recognizer':
      return !said.some(isRecognition);
    // Visits from before sources were stored were all matched by weight.
    case 'weight':
    case null:
      return !said.some(isWeightMatch);
    default:
      return true;
  }
}
