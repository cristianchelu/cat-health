import type { Kysely } from 'kysely';

import type { Database } from '../../database/index.ts';
import type {
  EventChanges,
  HistoryLine,
} from '../../database/types/EventHistoryTable.ts';
import type { Event } from '../../database/types/EventTable.ts';
import { eventAndDescendantIds } from '../events/eventTree.ts';
import { syncMealMoisture } from '../food/enrichFoodIntake.ts';
import {
  findVisitWeight,
  nameVisitWeight,
  setVisitWeight,
} from '../litterbox/visitWeight.ts';
import { type HistoryInput, insertLines, loadHistory } from './eventHistory.ts';
import {
  applyChanges,
  changesBetween,
  type EventState,
  stateOf,
} from './eventState.ts';
import { replay } from './replay.ts';

/** What a machine says about an event, and in `result.changes` what that makes of its fields. */
export type Answer = Pick<
  HistoryInput,
  'source' | 'analyzer' | 'result' | 'inputs'
>;

/** An event with the weight under it, as the row and as the state it stands for. It may be a deleted one. */
interface CurrentEvent {
  row: Event;
  state: EventState;
}

async function loadCurrent(
  trx: Kysely<Database>,
  eventId: number,
): Promise<CurrentEvent | null> {
  const row = await trx
    .selectFrom('event_record')
    .selectAll()
    .where('id', '=', eventId)
    .executeTakeFirst();
  if (!row) return null;
  const weight =
    row.data.type === 'litterbox_use'
      ? await findVisitWeight(trx, eventId)
      : undefined;
  return { row, state: stateOf(row, weight) };
}

export interface AnsweredEvent {
  row: Event;
  before: EventState;
  after: EventState;
}

/**
 * Adds a machine's answer to a stored event, a deleted one too, and works out
 * its fields anew. What a person decided stays, with the answer kept beside it.
 * An answer that repeats its source's last one and changes nothing is not
 * stored, so a pass over unchanged visits writes nothing. Null when there is no
 * such event.
 */
export function recordAnswer(
  db: Kysely<Database>,
  eventId: number,
  answer: Answer,
): Promise<AnsweredEvent | null> {
  return db.transaction().execute(async (trx) => {
    const [current, history, pets] = await Promise.all([
      loadCurrent(trx, eventId),
      loadHistory(trx, eventId),
      existingPetIds(trx),
    ]);
    if (!current) return null;

    const line: HistoryInput = { ...answer, action: 'answer' };
    const first = missingFirstLine(current, history);
    const changes = changesBetween(
      replay([...history, ...first], pets),
      replay([...history, ...first, line], pets),
    );
    const before = current.state;
    if (Object.keys(changes).length === 0) {
      if (!repeatsLast(history, answer))
        await insertLines(trx, eventId, [line]);
      return { row: current.row, before, after: before };
    }

    const after = applyChanges(before, changes);
    await insertLines(trx, eventId, [...first, line]);
    const row = await writeChanges(trx, current.row, after, changes);
    return { row, before, after };
  });
}

async function existingPetIds(
  trx: Kysely<Database>,
): Promise<ReadonlySet<number>> {
  const pets = await trx.selectFrom('pet').select('id').execute();
  return new Set(pets.map(({ id }) => id));
}

/** A line an event was born with says nothing of `changes`, so those do not count then. */
function repeatsLast(history: readonly HistoryLine[], answer: Answer): boolean {
  const previous = history.findLast(
    ({ action, source }) => action === 'answer' && source === answer.source,
  );
  if (!previous) return false;
  const withChanges = previous.result.changes !== undefined;
  const says = ({ analyzer, result, inputs }: Answer) => {
    const { changes, ...said } = result;
    return JSON.stringify([
      analyzer,
      said,
      inputs ?? null,
      withChanges ? changes : null,
    ]);
  };
  return says(previous) === says(answer);
}

/**
 * Saves what a person changed on an event, as one line of its history. `edit`
 * is given the event as it stands and returns it as it should be. Returns the
 * row as saved, or null when there is no such event.
 */
export async function saveEdit(
  trx: Kysely<Database>,
  eventId: number,
  edit: (state: EventState) => EventState | Promise<EventState>,
): Promise<Event | null> {
  const current = await loadCurrent(trx, eventId);
  if (!current || current.row.deleted_at) return null;

  const after = await edit(current.state);
  const changes = changesBetween(current.state, after);
  if (Object.keys(changes).length === 0) return current.row;

  await insertSave(trx, current, { action: 'edit', result: { changes } });
  return writeChanges(trx, current.row, after, changes);
}

/**
 * Hides an event and all under it. Nothing of it is lost: the rows, their
 * photos and their traces stay. One time marks all that one delete hid.
 */
export async function deleteEvent(
  trx: Kysely<Database>,
  eventId: number,
): Promise<void> {
  const current = await loadCurrent(trx, eventId);
  if (!current || current.row.deleted_at) return;

  await insertSave(trx, current, { action: 'delete', result: {} });
  await trx
    .updateTable('event_record')
    .set({ deleted_at: new Date() })
    .where('id', 'in', await eventAndDescendantIds(trx, eventId))
    .where('deleted_at', 'is', null)
    .execute();
}

/** Adds a person's save, after the event as it was when nothing had changed it yet. */
async function insertSave(
  trx: Kysely<Database>,
  current: CurrentEvent,
  save: Pick<HistoryInput, 'action' | 'result'>,
): Promise<void> {
  const history = await loadHistory(trx, current.row.id);
  await insertLines(trx, current.row.id, [
    ...missingFirstLine(current, history),
    { source: 'person', analyzer: 'manual', ...save },
  ]);
}

/** The event as it is before anything changes it, unless its history already has that. */
function missingFirstLine(
  { row, state }: CurrentEvent,
  history: readonly HistoryLine[],
): HistoryInput[] {
  if (history.some(({ action }) => action === 'first')) return [];
  const { cat_weight, ...fields } = state;
  const isVisit = state.data.type === 'litterbox_use';
  const isPersons = row.device_id === null;
  const wasTouched =
    row.human_reviewed || row.attributed_by === 'manual' || row.note !== null;
  return [
    {
      source: isPersons ? 'person' : 'device',
      analyzer: isPersons ? 'manual' : 'device',
      action: 'first',
      result: {
        changes: { ...fields, ...(isVisit ? { cat_weight } : {}) },
        ...(!isPersons && wasTouched ? { before_history: true } : {}),
      },
    },
  ];
}

/** Writes `changes`, which lead to `state`, on the event and what hangs from it. */
async function writeChanges(
  trx: Kysely<Database>,
  row: Event,
  state: EventState,
  changes: EventChanges,
): Promise<Event> {
  const { who, when, reviewed, note } = changes;
  const dataChanged =
    changes.data !== undefined || changes.data_removed !== undefined;
  const columns = {
    ...who,
    ...(when && {
      timestamp: new Date(when.timestamp),
      timestamp_precision: when.precision,
    }),
    ...(reviewed !== undefined && { human_reviewed: reviewed }),
    ...(note !== undefined && {
      note: note?.text ?? null,
      note_updated_at: note?.written_at ? new Date(note.written_at) : null,
    }),
    ...(dataChanged && { data: state.data }),
  };
  const saved =
    Object.keys(columns).length === 0
      ? row
      : await trx
          .updateTable('event_record')
          .set(columns)
          .where('id', '=', row.id)
          .returningAll()
          .executeTakeFirstOrThrow();

  // Children were produced by the event, so they keep its time.
  if (when) {
    await trx
      .updateTable('event_record')
      .set({
        timestamp: saved.timestamp,
        timestamp_precision: saved.timestamp_precision,
      })
      .where('parent_event_id', '=', row.id)
      .execute();
  }
  if (saved.data.type === 'litterbox_use') {
    if (who) await nameVisitWeight(trx, row.id, who);
    if (changes.cat_weight !== undefined) {
      await setVisitWeight(trx, saved, changes.cat_weight);
    }
  }
  if (saved.data.type === 'food_intake' && (who || dataChanged)) {
    await syncMealMoisture(trx, saved, saved.data, { amount: dataChanged });
  }
  return saved;
}
