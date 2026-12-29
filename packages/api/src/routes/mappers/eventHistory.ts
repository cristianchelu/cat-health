import { isDeepStrictEqual } from 'node:util';

import { Type } from '@fastify/type-provider-typebox';
import {
  EVENT_HISTORY_FACTS,
  EventTypeSchema,
  parseWithSchema,
  type EventHistoryFact,
  type EventHistoryFactsDTO,
  type EventHistoryLineDTO,
  type EventType,
} from 'shared';

import type {
  EventChanges,
  HistoryLine,
  HistoryResult,
} from '../../database/types/EventHistoryTable.ts';
import { StoredEliminationTypeSchema } from '../../database/types/storedEventData.ts';
import {
  type EventAttributionColumns,
  isResolvedCause,
} from '../../domain/eventAttribution.ts';
import {
  type CurrentEvent,
  missingFirstLine,
} from '../../services/history/changeEvent.ts';
import type { HistoryInput } from '../../services/history/eventHistory.ts';
import {
  changesBetween,
  type FieldValues,
} from '../../services/history/eventState.ts';
import { replay, savesOf } from '../../services/history/replay.ts';

/** What the recognizer's answers from before models were noted are filed under. */
const UNKNOWN_MODEL = 'legacy';

/** The keys of an event's `data` a line of its history shows. */
const ShownDataSchema = Type.Object({
  elimination_type: Type.Optional(StoredEliminationTypeSchema),
  elimination_weight: Type.Optional(Type.Number()),
  straining: Type.Optional(Type.Boolean()),
  amount: Type.Optional(Type.Number()),
  weight: Type.Optional(Type.Number()),
  food_id: Type.Optional(Type.Integer()),
});

/** Stored history → what each line said, what it replaced and whether it counted, oldest first. */
export function historyLinesToDto(
  current: CurrentEvent,
  history: readonly HistoryLine[],
  existingPets: ReadonlySet<number>,
): EventHistoryLineDTO[] {
  const { row, state } = current;
  const { type } = row.data;
  const { undone } = savesOf(history);
  const firstAt = history.findIndex(({ action }) => action === 'first');

  /** The event's fields once line `index` was in. */
  const fieldsAfter = (index: number): FieldValues => {
    if (firstAt === -1) return state;
    return replay(history.slice(0, Math.max(index, firstAt) + 1), existingPets);
  };

  const inOrder = history.flatMap((line, index): EventHistoryLineDTO[] => {
    const { id, action, source, result } = line;
    if (action === 'first' || action === 'undo' || action === 'redo') return [];
    const isDevices = source === 'device' || source === 'camera';
    const base: EventHistoryLineDTO = {
      id,
      action,
      source,
      device_id: isDevices ? (line.device_id ?? row.device_id) : null,
      model:
        source === 'recognizer' && line.analyzer !== UNKNOWN_MODEL
          ? line.analyzer
          : null,
      created_at: line.created_at.toISOString(),
      said: {},
      was: {},
      unused: [],
      reason: result.reason ?? null,
      undone: undone.has(id),
    };
    if (action === 'answer') {
      const said = answeredFacts(result, type);
      const unused = unusedFacts(said, [fieldsAfter(index), state], type);
      return [{ ...base, said, unused }];
    }
    if (action === 'edit' && firstAt !== -1 && index > firstAt) {
      const before = fieldsAfter(index - 1);
      return [{ ...base, ...savedFacts(before, fieldsAfter(index), type) }];
    }
    return [base];
  });
  // What an event comes with is stored at one moment; the device spoke first.
  const lines = inOrder.toSorted(byTimeDeviceFirst);

  const first =
    firstAt === -1 ? missingFirstLine(current, history)[0] : history[firstAt];
  if (!first) return lines;
  const firstDto = firstLineToDto(current, first, history[firstAt]?.id ?? null);
  if (first.result.before_history) {
    const at = firstAt === -1 ? lines.length : firstAt;
    return lines.toSpliced(at, 0, firstDto);
  }
  // A device that gave its own answer has said how the event came.
  const saidByDevice = history
    .slice(0, firstAt === -1 ? history.length : firstAt)
    .some(({ action, source }) => action === 'answer' && source === 'device');
  return saidByDevice ? lines : [firstDto, ...lines];
}

const byTimeDeviceFirst = (
  a: EventHistoryLineDTO,
  b: EventHistoryLineDTO,
): number =>
  (a.created_at ?? '').localeCompare(b.created_at ?? '') ||
  Number(b.source === 'device') - Number(a.source === 'device');

function firstLineToDto(
  { row }: CurrentEvent,
  { source, result }: HistoryInput,
  id: number | null,
): EventHistoryLineDTO {
  const { changes = {}, before_history = false } = result;
  const { data, cat_weight } = changes;
  const { straining, ...readings } = withoutNulls(
    factsIn({ data, cat_weight }, row.data.type),
  );
  const { who } = factsIn({ who: changes.who }, row.data.type);
  const isNamed =
    changes.who !== undefined &&
    isResolvedCause(changes.who.caused_by) &&
    (before_history ||
      source === 'person' ||
      isNamedByDevice(changes.who, row.data.type));
  const line: Omit<EventHistoryLineDTO, 'source' | 'device_id' | 'created_at'> =
    {
      id,
      action: 'first',
      model: null,
      said: {
        ...readings,
        ...(isNamed ? { who } : {}),
        ...(straining ? { straining } : {}),
      },
      was: {},
      unused: [],
      reason: null,
      undone: false,
    };
  // What the device had said is gone, so the values count as the person's.
  if (before_history) {
    return { ...line, source: 'person', device_id: null, created_at: null };
  }
  return {
    ...line,
    source,
    device_id: row.device_id,
    created_at: (row.recorded_at ?? row.timestamp).toISOString(),
  };
}

/** Whether the device told who it was, and not a weight match or a photo. */
function isNamedByDevice(
  { caused_by, attributed_by }: EventAttributionColumns,
  type: EventType,
): boolean {
  // Of the cats from before sources were stored, only a feeder read a chip.
  if (caused_by === 'pet' && attributed_by === null) {
    return type === 'food_intake';
  }
  return attributed_by !== 'weight' && attributed_by !== 'recognizer';
}

function factsIn(
  {
    who,
    when,
    reviewed,
    note,
    data,
    data_removed = [],
    cat_weight,
  }: EventChanges,
  type: EventType,
): EventHistoryFactsDTO {
  const facts: EventHistoryFactsDTO = {};
  if (who) {
    facts.who = {
      pet_ids: who.pet_id === null ? [] : [who.pet_id],
      caused_by: who.caused_by,
    };
  }
  const shown = parseWithSchema(ShownDataSchema, data ?? {}) ?? {};
  const { elimination_type, elimination_weight, amount } = shown;
  if (elimination_type !== undefined) facts.elimination_type = elimination_type;
  if (elimination_weight !== undefined) facts.waste_g = elimination_weight;
  if (amount !== undefined) {
    if (type === 'water_intake') facts.water_ml = amount;
    else facts.food_g = amount;
  }
  if (shown.food_id !== undefined) facts.food_id = shown.food_id;
  if (data_removed.includes('food_id')) facts.food_id = null;
  if (shown.weight !== undefined) facts.cat_weight_g = shown.weight;
  if (cat_weight !== undefined) facts.cat_weight_g = cat_weight?.grams ?? null;
  if (shown.straining !== undefined) facts.straining = shown.straining;
  if (when) {
    facts.time = { timestamp: when.timestamp, precision: when.precision };
  }
  if (note !== undefined) facts.note = note !== null;
  if (reviewed !== undefined) facts.reviewed = reviewed;
  return facts;
}

const withoutNulls = (facts: EventHistoryFactsDTO): EventHistoryFactsDTO =>
  Object.fromEntries(
    Object.entries(facts).filter(([, value]) => value !== null),
  );

const factNames = (facts: EventHistoryFactsDTO): EventHistoryFact[] =>
  EVENT_HISTORY_FACTS.filter((fact) => facts[fact] !== undefined);

const pickFacts = (
  facts: EventHistoryFactsDTO,
  names: readonly EventHistoryFact[],
): EventHistoryFactsDTO =>
  Object.fromEntries(
    names
      .filter((name) => facts[name] !== undefined)
      .map((name) => [name, facts[name]]),
  );

const kindOf = ({ data }: FieldValues): EventType | undefined =>
  parseWithSchema(EventTypeSchema, data.type) ?? undefined;

function answeredFacts(
  {
    changes = {},
    candidates,
    caused_by,
    cat_weight_g,
    elimination_type,
    waste_weight_g,
  }: HistoryResult,
  type: EventType,
): EventHistoryFactsDTO {
  const facts = withoutNulls(factsIn(changes, type));
  if (candidates || caused_by) {
    const pets = candidates ?? [];
    const named = pets.length > 0 ? 'pet' : 'unknown';
    facts.who = { pet_ids: pets, caused_by: caused_by ?? named };
  }
  if (cat_weight_g !== undefined) facts.cat_weight_g = cat_weight_g;
  if (elimination_type) facts.elimination_type = elimination_type;
  // A scale that drifted below empty weighed nothing.
  if (waste_weight_g !== undefined) facts.waste_g = Math.max(0, waste_weight_g);
  return facts;
}

/** What a save changed and what stood there before. */
function savedFacts(
  before: FieldValues,
  after: FieldValues,
  type: EventType,
): Pick<EventHistoryLineDTO, 'said' | 'was'> {
  const { reviewed, who, ...rest } = factsIn(
    changesBetween(before, after),
    type,
  );
  const { who: oldWho, ...oldRest } = factsIn(
    changesBetween(after, before),
    type,
  );
  const isNewWho = who !== undefined && !isDeepStrictEqual(who, oldWho);
  const isNewKind = before.data.type !== after.data.type;
  const changed: EventHistoryFactsDTO = {
    ...(isNewKind ? { kind: kindOf(after) } : {}),
    ...(isNewWho ? { who } : {}),
    ...rest,
  };
  const changedNames = factNames(changed);
  if (changedNames.length > 0) {
    const old: EventHistoryFactsDTO = {
      kind: kindOf(before),
      who: oldWho,
      ...oldRest,
      // A note says only whether it was written or removed.
      note: undefined,
    };
    return { said: changed, was: withoutNulls(pickFacts(old, changedNames)) };
  }
  // Saying a guess was right changes nothing but whose word it is.
  if (who) return { said: { who }, was: {} };
  return { said: reviewed ? { reviewed } : {}, was: {} };
}

/** The facts of an answer the event took at none of `moments`. */
function unusedFacts(
  said: EventHistoryFactsDTO,
  moments: readonly FieldValues[],
  type: EventType,
): EventHistoryFact[] {
  const isTaken = (fact: EventHistoryFact, fields: FieldValues): boolean => {
    if (fact === 'who') return isWhoTaken(said.who, fields.who);
    const { data, cat_weight } = fields;
    const stood = factsIn({ data, cat_weight }, type);
    if (fact === 'waste_g') return isSameWaste(said.waste_g, stood.waste_g);
    return isDeepStrictEqual(said[fact], stood[fact]);
  };
  return factNames(said).filter(
    (fact) => !moments.some((fields) => isTaken(fact, fields)),
  );
}

/**
 * The box and the server each round the same reading, which put them a gram
 * apart in 4 of 32 stored answers and never further.
 */
const isSameWaste = (a: number | undefined, b: number | undefined): boolean =>
  a !== undefined && b !== undefined && Math.abs(a - b) <= 1;

/** One that could not tell is taken where the event does not know either. */
function isWhoTaken(
  said: EventHistoryFactsDTO['who'],
  { pet_id, caused_by }: FieldValues['who'],
): boolean {
  if (!said) return true;
  if (pet_id !== null) return said.pet_ids.includes(pet_id);
  if (said.caused_by === 'pet') {
    return said.pet_ids.length > 1 && !isResolvedCause(caused_by);
  }
  return said.caused_by === caused_by;
}
