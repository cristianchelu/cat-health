import { isDeepStrictEqual } from 'node:util';

import type { Kysely } from 'kysely';

import { decodeLitterboxRawData, deriveLitterboxSampleRateHz } from 'shared';

import type { Database } from '../../database/index.ts';
import type { Event } from '../../database/types/EventTable.ts';
import { recordAnswer } from '../history/changeEvent.ts';
import { referenceWeights } from '../pets/referenceWeights.ts';
import { scoreTrace, traceDataChanges } from './scoreTrace.ts';

export interface ReidentifyLitterboxVisitsResult {
  processed: number;
  updated_pet: number;
  updated_weight: number;
  updated_analysis: number;
  skipped: number;
}

async function reidentifyOneVisit(
  db: Kysely<Database>,
  row: Event,
): Promise<
  | 'skipped'
  | { petChanged: boolean; weightChanged: boolean; analysisChanged: boolean }
> {
  const existing = row.data;
  if (existing.type !== 'litterbox_use') {
    return 'skipped';
  }

  const decoded = row.raw_data
    ? decodeLitterboxRawData(
        new Uint8Array(
          row.raw_data.buffer,
          row.raw_data.byteOffset,
          row.raw_data.byteLength,
        ),
      )
    : null;
  const weights = decoded?.weights;
  if (!weights?.length) {
    return 'skipped';
  }

  const sampleRateHz = deriveLitterboxSampleRateHz(decoded, existing.duration);
  const { catWeightG, verdict } = scoreTrace(
    await referenceWeights(db, row.timestamp),
    weights,
    sampleRateHz,
  );
  const recorded = await recordAnswer(db, row.id, {
    ...verdict,
    result: {
      ...verdict.result,
      changes: {
        data: traceDataChanges(verdict.result, sampleRateHz),
        cat_weight:
          catWeightG === null ? null : { grams: catWeightG, reviewed: false },
      },
    },
  });
  if (!recorded) return 'skipped';

  const { before, after } = recorded;
  const petChanged = before.who.pet_id !== after.who.pet_id;
  return {
    petChanged,
    weightChanged:
      before.cat_weight?.grams !== after.cat_weight?.grams ||
      (petChanged && after.cat_weight !== null),
    analysisChanged: !isDeepStrictEqual(before.data, after.data),
  };
}

export async function reidentifyLitterboxVisits(
  db: Kysely<Database>,
  deviceId: number,
  after: Date,
): Promise<ReidentifyLitterboxVisitsResult> {
  const visits = await db
    .selectFrom('event')
    .selectAll()
    .where('device_id', '=', deviceId)
    .where('parent_event_id', 'is', null)
    .where('type', '=', 'litterbox_use')
    .where('timestamp', '>', after)
    .orderBy('timestamp', 'asc')
    .execute();

  let updated_pet = 0;
  let updated_weight = 0;
  let updated_analysis = 0;
  let skipped = 0;

  for (const row of visits) {
    const result = await reidentifyOneVisit(db, row);
    if (result === 'skipped') {
      skipped += 1;
    } else {
      if (result.petChanged) updated_pet += 1;
      if (result.weightChanged) updated_weight += 1;
      if (result.analysisChanged) updated_analysis += 1;
    }
  }

  return {
    processed: visits.length,
    updated_pet,
    updated_weight,
    updated_analysis,
    skipped,
  };
}
