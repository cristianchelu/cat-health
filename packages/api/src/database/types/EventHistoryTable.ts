import type { Static } from '@fastify/type-provider-typebox';
import { Type } from '@fastify/type-provider-typebox';
import type { ColumnType, Generated, Insertable, Selectable } from 'kysely';
import { literalUnion, NON_PET_CAUSES, type TimestampPrecision } from 'shared';

import type { EventAttributionColumns } from '../../domain/eventAttribution.ts';
import {
  StoredEliminationTypeSchema,
  StoredLitterboxAnalysisStatePeriodSchema,
} from './storedEventData.ts';

/**
 * Who said it. `server` is this app's own analysis of what a device measured,
 * `device` what the device concluded itself, `recognizer` what a model made of
 * a photo, `camera` what a camera detected itself, `person` what someone saved.
 */
export type HistorySource =
  | 'server'
  | 'device'
  | 'recognizer'
  | 'camera'
  | 'person';

/**
 * What a line is. `first` holds the event as it was before its first change,
 * `answer` what a source made of it, `failed` that one was asked and could not
 * answer, `edit` and `delete` a person's save.
 * `undo` and `redo` name the save they act on in `target_id`.
 */
export type HistoryAction =
  | 'first'
  | 'answer'
  | 'failed'
  | 'edit'
  | 'delete'
  | 'undo'
  | 'redo';

/** A field is absent when the source did not judge it. */
export const StoredVerdictResultSchema = Type.Object({
  /**
   * The pets it could have been, likeliest first: one is an identification,
   * several are pets the source cannot tell apart, none is an answer too.
   */
  candidates: Type.Optional(Type.Array(Type.Integer())),
  /** What caused it, when that was visibly no pet of ours. */
  caused_by: Type.Optional(literalUnion(NON_PET_CAUSES)),
  cat_weight_g: Type.Optional(Type.Number()),
  elimination_type: Type.Optional(StoredEliminationTypeSchema),
  waste_weight_g: Type.Optional(Type.Number()),
  segments: Type.Optional(Type.Array(StoredLitterboxAnalysisStatePeriodSchema)),
});
export type VerdictResult = Static<typeof StoredVerdictResultSchema>;

/**
 * New values of an event's fields, each absent when it did not change. Fields
 * that are one decision are one entry, so an undo never splits them.
 */
export interface EventChanges {
  who?: EventAttributionColumns;
  when?: { timestamp: string; precision: TimestampPrecision | null };
  reviewed?: boolean;
  note?: { text: string; written_at: string | null } | null;
  /** By key of the event's `data`. */
  data?: Record<string, unknown>;
  /** The keys that left `data`. */
  data_removed?: string[];
  /** A visit's cat weight; null when it has none. */
  cat_weight?: { grams: number; reviewed: boolean } | null;
}

export interface HistoryResult extends VerdictResult {
  changes?: EventChanges;
  /**
   * On a `first` line of an event a person had already touched: what they
   * found is lost, so these values count as theirs.
   */
  before_history?: true;
  /** A model's own words, kept where they named nothing. */
  reply?: string;
  /** Why a `failed` line has no answer. */
  reason?: string;
}

/** What the source judged by, where a re-run could see something else. */
export interface VerdictInputs {
  /** Each pet's reference weight in grams at the time, by pet id. */
  reference_weights: Record<string, number>;
}

/** One line per thing said or done about an event, never changed once written. */
export interface EventHistoryTable {
  id: Generated<number>;
  event_id: ColumnType<number, number, never>;
  source: ColumnType<HistorySource, HistorySource, never>;
  /** The algorithm, model or firmware behind it, with its version if it has one; `manual` for a person. */
  analyzer: ColumnType<string, string, never>;
  action: ColumnType<HistoryAction, HistoryAction | undefined, never>;
  created_at: ColumnType<Date, Date, never>;
  result: ColumnType<HistoryResult, HistoryResult, never>; // JSON
  inputs: ColumnType<
    VerdictInputs | null,
    VerdictInputs | null | undefined,
    never
  >; // JSON
  /** On an undo or redo, the save it acts on. */
  target_id: ColumnType<number | null, number | null | undefined, never>;
  /** The device that said it, where an event is told of by two. */
  device_id: ColumnType<number | null, number | null | undefined, never>;
  /** That device's key for the record, unique per device. */
  external_id: ColumnType<string | null, string | null | undefined, never>;
}

export type HistoryLine = Selectable<EventHistoryTable>;
export type NewHistoryLine = Insertable<EventHistoryTable>;
