import { isDeepStrictEqual } from 'node:util';

import { subDays } from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';
import type { Kysely } from 'kysely';
import {
  intakePetOf,
  resolveFoodBand,
  resolveWaterBand,
  type FoodBand,
  type IntakeGap,
  type IntakePet,
  type WaterBand,
} from 'shared';

import type { Database } from '../../database/index.ts';
import type { NewEvent } from '../../database/types/EventTable.ts';
import type { PetAltered } from '../../database/types/PetTable.ts';
import { parseStoredEventData } from '../../database/types/storedEventData.ts';
import { attributionColumns } from '../../domain/eventAttribution.ts';
import type {
  IntakeTargetEventData,
  WeightTargetEventData,
} from '../../domain/events.ts';
import { formatBirthDate } from '../../helpers/birthDate.ts';
import {
  latestWeighIns,
  type DeviceWeighIn,
} from '../events/latestWeighIns.ts';
import {
  BAND_WEIGHT_WINDOW_DAYS,
  DEFAULT_TARGETS,
  bandWeightG,
  targetsAt,
  type FoodTarget,
  type TargetEvent,
  type TargetsInEffect,
  type WaterTarget,
  type WeighIn,
} from './intakeTargets.ts';

/** A band, or the reason a preset has none. */
type Outcome<Band> = Band | { gap: IntakeGap };

/** A pet's dietary needs on one day: what is set, and what it resolves to. */
export interface DietaryNeeds {
  targets: TargetsInEffect;
  /** The weight the bands are worked out at; null when she has never been weighed. */
  weightG: number | null;
  /** Each band, or why its preset has none. Null without a weight, since every band needs one. */
  food: Outcome<FoodBand> | null;
  water: Outcome<WaterBand> | null;
}

/** The pet fields a band depends on. */
interface NeedsPet {
  birth_date: Date | string | null;
  altered: PetAltered;
}

/** When to resolve for: the moment, and the zone its calendar day is read in. */
export interface ResolveAt {
  now: Date;
  timezone: string;
}

/** Everything resolving a pet's bands over a span of time reads, loaded once. */
export interface NeedsInputs {
  pet: NeedsPet;
  /** Oldest first. */
  targetEvents: readonly TargetEvent[];
  /** Oldest first, reaching far enough back for the first day's band weight. */
  weighIns: readonly WeighIn[];
}

/** The inputs for any moment between `from` and `until`, or undefined when there is no such pet. */
export async function loadNeedsInputs(
  db: Kysely<Database>,
  petId: number,
  from: Date,
  until: Date,
): Promise<NeedsInputs | undefined> {
  const [pet, targetEvents, weighIns] = await Promise.all([
    db
      .selectFrom('pet')
      .select(['birth_date', 'altered'])
      .where('id', '=', petId)
      .executeTakeFirst(),
    loadTargetEvents(db, [petId], until),
    loadWeighIns(db, [petId], from, until),
  ]);
  if (!pet) return undefined;
  return {
    pet,
    targetEvents: targetEvents.get(petId) ?? [],
    weighIns: weighIns.get(petId) ?? [],
  };
}

/** A pet's dietary needs as of `at`, or undefined when there is no such pet. */
export async function loadDietaryNeeds(
  db: Kysely<Database>,
  petId: number,
  at: ResolveAt,
): Promise<DietaryNeeds | undefined> {
  const inputs = await loadNeedsInputs(db, petId, at.now, at.now);
  if (!inputs) return undefined;

  const targets = targetsAt(inputs.targetEvents, at.now);
  const weightG = bandWeightG(inputs.weighIns, at.now);
  const on = formatInTimeZone(at.now, at.timezone, 'yyyy-MM-dd');
  return resolveDietaryNeeds(inputs.pet, targets, weightG, on);
}

/**
 * The bands a day's totals are judged against, as of `at` on the calendar day
 * `on`. A band is null when it is not tracked, when its preset has no answer,
 * or when she has never been weighed.
 */
export function trackedBandsAt(
  inputs: NeedsInputs,
  at: Date,
  on: string,
): { food: FoodBand | null; water: WaterBand | null } {
  const targets = targetsAt(inputs.targetEvents, at);
  const weightG = bandWeightG(inputs.weighIns, at);
  if (weightG === null) return { food: null, water: null };

  const intakePet = intakePetFor(inputs.pet, targets, weightG, on);
  const { food, water } = targets;
  return {
    food: food.tracked
      ? bandOrNull(resolveFoodBand(food.setting, food.plan, intakePet))
      : null,
    water: water.tracked
      ? bandOrNull(resolveWaterBand(water.setting, water.plan, intakePet))
      : null,
  };
}

/** An outcome's band, or null when it is the reason there is none. */
function bandOrNull<Band extends object>(outcome: Outcome<Band>): Band | null {
  if ('gap' in outcome) return null;
  return outcome;
}

/**
 * Pins a pet to today's default plan: one food and one water target event at
 * `now`, on the first notches. From then on she resolves against these
 * snapshots, so a later change to the defaults does not reach her.
 */
export async function pinDefaultTargets(
  db: Kysely<Database>,
  petId: number,
  now: Date,
): Promise<void> {
  const { food, water } = DEFAULT_TARGETS;
  await db
    .insertInto('event_record')
    .values([
      targetEvent(
        petId,
        { type: 'intake_target', kind: 'food', measure: 'amount', ...food },
        now,
        'app',
      ),
      targetEvent(
        petId,
        { type: 'intake_target', kind: 'water', measure: 'amount', ...water },
        now,
        'app',
      ),
    ])
    .execute();
}

/** What the request to change a pet's dietary needs may carry; a part left out stays as it is. */
export interface DietaryNeedsChange {
  food?: Pick<FoodTarget, 'tracked' | 'setting'>;
  water?: Pick<WaterTarget, 'tracked' | 'setting'>;
  /** Null clears the target weight. */
  targetWeightG?: number | null;
}

/**
 * Appends one event for each part of `change` that differs from what is in
 * effect, all at `at.now`, and returns the needs as they then resolve. A band
 * keeps the plan it already had, so saving never moves a pet to a newer
 * default. Undefined when there is no such pet.
 */
export async function saveDietaryNeeds(
  db: Kysely<Database>,
  petId: number,
  change: DietaryNeedsChange,
  at: ResolveAt,
): Promise<DietaryNeeds | undefined> {
  return db.transaction().execute(async (trx) => {
    const [pet, targetEvents] = await Promise.all([
      trx
        .selectFrom('pet')
        .select('id')
        .where('id', '=', petId)
        .executeTakeFirst(),
      loadTargetEvents(trx, [petId], at.now),
    ]);
    if (!pet) return undefined;

    const current = targetsAt(targetEvents.get(petId) ?? [], at.now);
    const events = changedTargets(current, change).map((data) =>
      targetEvent(petId, data, at.now, 'owner'),
    );
    if (events.length > 0) {
      await trx.insertInto('event_record').values(events).execute();
    }
    return loadDietaryNeeds(trx, petId, at);
  });
}

/** The snapshots to append: one for each part of `change` that differs from `current`. */
function changedTargets(
  current: TargetsInEffect,
  change: DietaryNeedsChange,
): (IntakeTargetEventData | WeightTargetEventData)[] {
  const changed: (IntakeTargetEventData | WeightTargetEventData)[] = [];

  if (change.food && !sameBand(current.food, change.food)) {
    changed.push({
      type: 'intake_target',
      kind: 'food',
      measure: 'amount',
      plan: current.food.plan,
      ...change.food,
    });
  }
  if (change.water && !sameBand(current.water, change.water)) {
    changed.push({
      type: 'intake_target',
      kind: 'water',
      measure: 'amount',
      plan: current.water.plan,
      ...change.water,
    });
  }
  if (
    change.targetWeightG !== undefined &&
    change.targetWeightG !== current.targetWeightG
  ) {
    changed.push({ type: 'weight_target', target_g: change.targetWeightG });
  }
  return changed;
}

/** Whether a band as set already is what a change asks for. */
function sameBand(
  current: { tracked: boolean; setting: unknown },
  change: { tracked: boolean; setting: unknown },
): boolean {
  return (
    current.tracked === change.tracked &&
    isDeepStrictEqual(current.setting, change.setting)
  );
}

/**
 * A target event about `petId`, taking effect and recorded at `now`. One the
 * owner set is theirs and verified; one the app wrote as a default is neither.
 */
function targetEvent(
  petId: number,
  data: IntakeTargetEventData | WeightTargetEventData,
  now: Date,
  setBy: 'owner' | 'app',
): NewEvent {
  const byOwner = setBy === 'owner';
  return {
    ...attributionColumns('pet', petId, byOwner ? 'manual' : null),
    device_id: null,
    parent_event_id: null,
    timestamp: now,
    recorded_at: now,
    data,
    raw_data: null,
    human_reviewed: byOwner,
  };
}

/**
 * Each pet's target events up to `until`, oldest first; every id asked for gets
 * a list. Each type reads its own partial index.
 */
export async function loadTargetEvents(
  db: Kysely<Database>,
  petIds: readonly number[],
  until: Date,
): Promise<Map<number, TargetEvent[]>> {
  const byPet = new Map<number, (TargetEvent & { id: number })[]>(
    petIds.map((petId) => [petId, []]),
  );
  if (petIds.length === 0) return byPet;

  const eventsOf = (type: 'intake_target' | 'weight_target') =>
    db
      .selectFrom('event')
      .select(['id', 'pet_id', 'timestamp', 'data'])
      .where('pet_id', 'in', [...petIds])
      .where('type', '=', type)
      .where('timestamp', '<=', until)
      .execute();
  const [intake, weight] = await Promise.all([
    eventsOf('intake_target'),
    eventsOf('weight_target'),
  ]);

  for (const row of [...intake, ...weight]) {
    if (row.pet_id == null) continue;
    const data = parseStoredEventData(row.data);
    if (data?.type !== 'intake_target' && data?.type !== 'weight_target') {
      continue;
    }
    byPet.get(row.pet_id)?.push({ id: row.id, at: row.timestamp, data });
  }
  for (const events of byPet.values()) {
    events.sort((a, b) => a.at.getTime() - b.at.getTime() || a.id - b.id);
  }
  return byPet;
}

/**
 * The weigh-ins `bandWeightG` needs for any moment between `from` and `until`,
 * per pet and oldest first: from one window before `from`, plus the last one
 * before that in case the window is empty. Every id asked for gets a list.
 */
export async function loadWeighIns(
  db: Kysely<Database>,
  petIds: readonly number[],
  from: Date,
  until: Date,
): Promise<Map<number, DeviceWeighIn[]>> {
  const byPet = new Map<number, DeviceWeighIn[]>(
    petIds.map((petId) => [petId, []]),
  );
  if (petIds.length === 0) return byPet;

  const windowStart = subDays(from, BAND_WEIGHT_WINDOW_DAYS);
  const [lastBefore, inWindow] = await Promise.all([
    latestWeighIns(db, petIds, windowStart),
    db
      .selectFrom('event')
      .select(['pet_id', 'device_id', 'timestamp', 'data'])
      .where('pet_id', 'in', [...petIds])
      .where('type', '=', 'weight_measurement')
      .where('timestamp', '>', windowStart)
      .where('timestamp', '<=', until)
      .orderBy('timestamp', 'asc')
      .execute(),
  ]);

  for (const [petId, weighIn] of lastBefore) {
    byPet.get(petId)?.push(weighIn);
  }
  for (const row of inWindow) {
    if (row.pet_id == null) continue;
    const data = parseStoredEventData(row.data);
    if (data?.type !== 'weight_measurement') continue;
    byPet.get(row.pet_id)?.push({
      at: row.timestamp,
      grams: data.weight,
      deviceId: row.device_id,
    });
  }
  return byPet;
}

/** `targets` resolved for a pet weighing `weightG` on the calendar day `on`. */
export function resolveDietaryNeeds(
  pet: NeedsPet,
  targets: TargetsInEffect,
  weightG: number | null,
  on: string,
): DietaryNeeds {
  if (weightG === null) {
    return { targets, weightG, food: null, water: null };
  }

  const intakePet = intakePetFor(pet, targets, weightG, on);
  const { food, water } = targets;

  return {
    targets,
    weightG,
    food: resolveFoodBand(food.setting, food.plan, intakePet),
    water: resolveWaterBand(water.setting, water.plan, intakePet),
  };
}

/** The cat as the models read her on `on`, at `weightG` and with the target weight in effect. */
function intakePetFor(
  pet: NeedsPet,
  targets: TargetsInEffect,
  weightG: number,
  on: string,
): IntakePet {
  const { targetWeightG } = targets;
  return intakePetOf(
    {
      birthDate: formatBirthDate(pet.birth_date),
      altered: pet.altered,
      kg: weightG / 1000,
      targetKg: targetWeightG === null ? null : targetWeightG / 1000,
    },
    on,
  );
}
