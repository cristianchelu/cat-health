import type { Kysely } from 'kysely';

import type { Database } from '../../database/index.ts';
import type {
  EventChanges,
  HistoryLine,
} from '../../database/types/EventHistoryTable.ts';
import type { Event } from '../../database/types/EventTable.ts';
import { eventAndDescendantIds } from '../events/eventTree.ts';
import { assertPresenceWriteAllowed } from '../events/petPresence.ts';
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
import { replay, savesOf } from './replay.ts';

/** What a machine says about an event, and in `result.changes` what that makes of its fields. */
export type Answer = Pick<
  HistoryInput,
  'source' | 'analyzer' | 'result' | 'inputs'
>;

/** An event with the weight under it, as the row and as the state it stands for. It may be a deleted one. */
export interface CurrentEvent {
  row: Event;
  state: EventState;
}

export async function loadCurrent(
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
 * stored, so a pass over unchanged visits writes nothing. `trace` replaces the
 * event's recording with a better one of the same moment. Null when there is no
 * such event.
 */
export function recordAnswer(
  db: Kysely<Database>,
  eventId: number,
  answer: Answer,
  trace?: Buffer,
): Promise<AnsweredEvent | null> {
  return db.transaction().execute(async (trx) => {
    if (trace) {
      await trx
        .updateTable('event_record')
        .set({ raw_data: trace })
        .where('id', '=', eventId)
        .execute();
    }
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

export async function existingPetIds(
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

export interface SavedEvent {
  row: Event;
  /** Null when nothing changed, so nothing was saved. */
  saveId: number | null;
}

/**
 * Saves what a person changed on an event, as one line of its history. `edit`
 * is given the event as it stands and returns it as it should be. Null when
 * there is no such event.
 */
export async function saveEdit(
  trx: Kysely<Database>,
  eventId: number,
  edit: (state: EventState) => EventState | Promise<EventState>,
): Promise<SavedEvent | null> {
  const current = await loadCurrent(trx, eventId);
  if (!current || current.row.deleted_at) return null;

  const after = await edit(current.state);
  const changes = changesBetween(current.state, after);
  if (Object.keys(changes).length === 0) {
    return { row: current.row, saveId: null };
  }

  const saveId = await insertSave(trx, current, {
    action: 'edit',
    result: { changes },
  });
  const row = await writeChanges(trx, current.row, after, changes);
  return { row, saveId };
}

/**
 * Hides an event and all under it. Nothing of it is lost: the rows, their
 * photos and their traces stay. One time marks all that one delete hid.
 * Returns the id of the save, or null when there was nothing to delete.
 */
export async function deleteEvent(
  trx: Kysely<Database>,
  eventId: number,
): Promise<number | null> {
  const current = await loadCurrent(trx, eventId);
  if (!current || current.row.deleted_at) return null;

  const saveId = await insertSave(trx, current, {
    action: 'delete',
    result: {},
  });
  await hide(trx, eventId);
  return saveId;
}

async function hide(trx: Kysely<Database>, eventId: number): Promise<void> {
  await trx
    .updateTable('event_record')
    .set({ deleted_at: new Date() })
    .where('id', 'in', await eventAndDescendantIds(trx, eventId))
    .where('deleted_at', 'is', null)
    .execute();
}

/** Brings back what one delete hid, and not what an earlier one had. */
async function unhide(
  trx: Kysely<Database>,
  { id, deleted_at }: Event,
): Promise<void> {
  await trx
    .updateTable('event_record')
    .set({ deleted_at: null })
    .where('id', 'in', await eventAndDescendantIds(trx, id))
    .where('deleted_at', '=', deleted_at)
    .execute();
}

/** An undo or redo the event's history no longer allows. Fastify answers it by its `statusCode`. */
export class SaveNotLatest extends Error {
  readonly statusCode = 409;

  constructor(message: string) {
    super(message);
    this.name = 'SaveNotLatest';
  }
}

/**
 * Undoes a person's save, or puts back one that was undone. `saveId` names the
 * save the person saw, which must still be the next one in line. What the save
 * had decided goes back to the save before it, or else to the machines, with
 * what they have said since. Returns the row, hidden or not; null when there is
 * no such event.
 */
export function moveThroughSaves(
  db: Kysely<Database>,
  eventId: number,
  action: 'undo' | 'redo',
  saveId: number,
): Promise<Event | null> {
  return db.transaction().execute(async (trx) => {
    const [current, history, pets] = await Promise.all([
      loadCurrent(trx, eventId),
      loadHistory(trx, eventId),
      existingPetIds(trx),
    ]);
    if (!current) return null;

    const { undoable, redoable } = savesOf(history);
    const save = history.find(({ id }) => id === saveId);
    if (!save || saveId !== (action === 'undo' ? undoable : redoable)) {
      throw new SaveNotLatest(`That is not the latest save to ${action}`);
    }

    const line: HistoryInput = {
      source: 'person',
      analyzer: 'manual',
      action,
      target_id: saveId,
      result: {},
    };
    if (save.action === 'delete') {
      await assertDeleteMayMove(trx, current.row, action);
      await insertLines(trx, eventId, [line]);
      await (action === 'undo' ? unhide(trx, current.row) : hide(trx, eventId));
      return (await loadCurrent(trx, eventId))?.row ?? null;
    }

    const changes = changesBetween(
      replay(history, pets),
      replay([...history, line], pets),
    );
    const after = applyChanges(current.state, changes);
    if (changes.who || changes.data || changes.data_removed) {
      await assertPresenceWriteAllowed(trx, {
        incoming: { petId: after.who.pet_id, data: after.data },
        existing: { petId: current.row.pet_id, data: current.row.data },
      });
    }
    await insertLines(trx, eventId, [line]);
    return writeChanges(trx, current.row, after, changes);
  });
}

/** Refuses to undo or redo a delete where the event could not be added or deleted by hand now. */
async function assertDeleteMayMove(
  trx: Kysely<Database>,
  { pet_id, data, parent_event_id }: Event,
  action: 'undo' | 'redo',
): Promise<void> {
  const side = { petId: pet_id, data };
  await assertPresenceWriteAllowed(
    trx,
    action === 'undo'
      ? { incoming: side, existing: null }
      : { incoming: null, existing: side },
  );
  if (action === 'redo' || parent_event_id === null) return;
  const parent = await trx
    .selectFrom('event')
    .select('id')
    .where('id', '=', parent_event_id)
    .executeTakeFirst();
  if (!parent) {
    throw new SaveNotLatest('The event this one belongs to is deleted');
  }
}

/** Adds a person's save, after the event as it was when nothing had changed it yet. Returns its id. */
async function insertSave(
  trx: Kysely<Database>,
  current: CurrentEvent,
  save: Pick<HistoryInput, 'action' | 'result'>,
): Promise<number> {
  const history = await loadHistory(trx, current.row.id);
  await insertLines(trx, current.row.id, missingFirstLine(current, history));
  const [{ id }] = await insertLines(trx, current.row.id, [
    { source: 'person', analyzer: 'manual', ...save },
  ]);
  return id;
}

/** The event as it is before anything changes it, unless its history already has that. */
export function missingFirstLine(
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
