import type { Static } from '@fastify/type-provider-typebox';
import { Type } from '@fastify/type-provider-typebox';
import type { ColumnType, Generated, Insertable, Selectable } from 'kysely';
import { literalUnion, NON_PET_CAUSES } from 'shared';

import {
  StoredEliminationTypeSchema,
  StoredLitterboxAnalysisStatePeriodSchema,
} from './storedEventData.ts';

/**
 * Who said it. `server` is this app's own analysis of what a device measured,
 * `device` what the device concluded itself, `recognizer` what a camera saw,
 * `person` what someone took back that leaves no mark on the event itself.
 */
export const VERDICT_SOURCES = [
  'server',
  'device',
  'recognizer',
  'person',
] as const;
export type VerdictSource = (typeof VERDICT_SOURCES)[number];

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
  /** The weight taken during the visit was false, and is not to be taken again. */
  cat_weight_removed: Type.Optional(Type.Literal(true)),
  elimination_type: Type.Optional(StoredEliminationTypeSchema),
  waste_weight_g: Type.Optional(Type.Number()),
  segments: Type.Optional(Type.Array(StoredLitterboxAnalysisStatePeriodSchema)),
});
export type VerdictResult = Static<typeof StoredVerdictResultSchema>;

/** What the source judged by, where a re-run could see something else. */
export interface VerdictInputs {
  /** Each pet's reference weight in grams at the time, by pet id. */
  reference_weights: Record<string, number>;
}

export interface EventVerdictTable {
  id: Generated<number>;
  event_id: ColumnType<number, number, never>;
  source: ColumnType<VerdictSource, VerdictSource, never>;
  /** The algorithm, model or firmware behind it, with its version if it has one. */
  analyzer: ColumnType<string, string, never>;
  created_at: ColumnType<Date, Date, never>;
  result: ColumnType<VerdictResult, VerdictResult, never>; // JSON
  inputs: ColumnType<
    VerdictInputs | null,
    VerdictInputs | null | undefined,
    never
  >; // JSON
}

export type EventVerdict = Selectable<EventVerdictTable>;
export type NewEventVerdict = Insertable<EventVerdictTable>;
