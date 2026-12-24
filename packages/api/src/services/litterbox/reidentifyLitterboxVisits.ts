import type { Kysely } from 'kysely';

import { decodeLitterboxRawData, deriveLitterboxSampleRateHz } from 'shared';

import type { Database } from '../../database/index.ts';
import type { Event } from '../../database/types/EventTable.ts';
import type {
  LitterboxUseEventData,
  WeightMeasurementEventData,
} from '../../domain/events.ts';
import { mergeAnalyzerIntoLitterboxData } from '../devices/providers/esphome/analyzeLitterboxUse.ts';
import { referenceWeights } from '../pets/referenceWeights.ts';
import { isNonPetCause } from '../../domain/eventAttribution.ts';
import { recordVerdict } from '../verdicts/eventVerdicts.ts';
import type { Statement } from '../verdicts/resolveVerdicts.ts';
import { recordVisitWeight } from './recordVisitWeight.ts';
import { scoreTrace } from './scoreTrace.ts';

export interface ReidentifyLitterboxVisitsResult {
  processed: number;
  updated_pet: number;
  updated_weight: number;
  updated_analysis: number;
  skipped: number;
}

function litterboxDataAnalysisChanged(
  before: LitterboxUseEventData,
  after: LitterboxUseEventData,
): boolean {
  return (
    before.elimination_type !== after.elimination_type ||
    (before.straining ?? false) !== (after.straining ?? false) ||
    before.sample_rate_hz !== after.sample_rate_hz ||
    JSON.stringify(before.segments ?? null) !==
      JSON.stringify(after.segments ?? null)
  );
}

/**
 * Whether a person has had the last word on a visit's weight: they reviewed
 * the visit as it stands, weight or none, corrected the weight, or removed it.
 */
function isWeightSettled(
  visit: Pick<Event, 'human_reviewed'>,
  weight: Pick<Event, 'human_reviewed'> | undefined,
  verdicts: readonly Statement[],
): boolean {
  if (visit.human_reviewed) return true;
  if (weight) return weight.human_reviewed;
  return verdicts.some(({ result }) => result.cat_weight_removed);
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
  const { analysis, candidates, verdict } = scoreTrace(
    await referenceWeights(db, row.timestamp),
    weights,
    sampleRateHz,
  );
  const recorded = await recordVerdict(db, row.id, verdict);
  if (!recorded) return 'skipped';
  const { before, after, verdicts } = recorded;
  const petChanged = before.pet_id !== after.pet_id;

  const newData = row.human_reviewed
    ? existing
    : mergeAnalyzerIntoLitterboxData(existing, analysis, sampleRateHz);
  const analysisChanged =
    !row.human_reviewed && litterboxDataAnalysisChanged(existing, newData);

  if (analysisChanged) {
    await db
      .updateTable('event')
      .set({ data: newData })
      .where('id', '=', row.id)
      .execute();
  }

  const weightChild = await db
    .selectFrom('event')
    .selectAll()
    .where('parent_event_id', '=', row.id)
    .where('type', '=', 'weight_measurement')
    .executeTakeFirst();

  if (isWeightSettled(row, weightChild, verdicts)) {
    // `recordVerdict` moved it along with its visit.
    const weightChanged = petChanged && weightChild !== undefined;
    return { petChanged, weightChanged, analysisChanged };
  }

  // A cat was weighed even when the weight cannot say which.
  const newWeightGrams =
    candidates.length > 0 &&
    analysis.catWeight > 0 &&
    !isNonPetCause(after.caused_by)
      ? Math.round(analysis.catWeight)
      : null;

  if (newWeightGrams === null) {
    if (!weightChild) {
      return { petChanged, weightChanged: false, analysisChanged };
    }
    await db.deleteFrom('event').where('id', '=', weightChild.id).execute();
    return { petChanged, weightChanged: true, analysisChanged };
  }

  if (!weightChild) {
    await recordVisitWeight(
      db,
      {
        deviceId: row.device_id,
        timestamp: row.timestamp,
        pet_id: after.pet_id,
        attributed_by: after.attributed_by ?? undefined,
      },
      row.id,
      newWeightGrams,
    );
    return { petChanged, weightChanged: true, analysisChanged };
  }

  const oldWeight =
    weightChild.data.type === 'weight_measurement'
      ? weightChild.data.weight
      : null;
  const weightChanged =
    oldWeight !== newWeightGrams || weightChild.pet_id !== after.pet_id;
  if (weightChanged) {
    const data: WeightMeasurementEventData = {
      type: 'weight_measurement',
      weight: newWeightGrams,
    };
    await db
      .updateTable('event')
      .set({ ...after, data })
      .where('id', '=', weightChild.id)
      .execute();
  }

  return { petChanged, weightChanged, analysisChanged };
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
