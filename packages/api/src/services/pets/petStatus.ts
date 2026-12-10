import { formatInTimeZone } from 'date-fns-tz';
import { sql, type Kysely } from 'kysely';
import { boundsOf } from 'shared';
import type { Database } from '../../database/index.ts';
import {
  parseStoredEventData,
  StoredEliminationTypeSchema,
} from '../../database/types/storedEventData.ts';
import type {
  PetPresenceContext,
  PetPresenceState,
} from '../../domain/events.ts';
import { floorToBucket } from '../analytics/analyticsCoverage.ts';
import { mealKcal } from '../analytics/dailyMetricTrends.ts';
import { loadReachableDevices } from '../devices/deviceEnablement.ts';
import {
  isProfileClosed,
  presenceAt,
  type PresenceRecord,
} from '../events/petPresence.ts';
import {
  hasDefecation,
  hasUrination,
} from '../litterbox/litterboxAnalytics.ts';
import {
  loadTargetEvents,
  loadWeighIns,
  trackedBandsAt,
  type ResolveAt,
} from '../nutrition/dietaryNeeds.ts';
import { targetsAt } from '../nutrition/intakeTargets.ts';
import { loadPetRows } from './loadPets.ts';
import {
  resolvePetFactSources,
  type PetFactSources,
} from './petFactSources.ts';

/** The bounds a day's total is judged against. */
type DayBounds = ReturnType<typeof boundsOf>;

/** What a pet's day is counted from. */
const DAILY_EVENT_TYPES = [
  'litterbox_use',
  'water_intake',
  'food_intake',
] as const;

export interface PetStatus {
  petId: number;
  name: string;
  breed: string;
  /** Local midnight that began today in the household's timezone; daily totals count from here. */
  dayStart: Date;
  sources: PetFactSources;
  /** Null before the first record. `since` is when the latest record took effect. */
  presence: {
    state: PetPresenceState;
    context: PetPresenceContext | null;
    since: Date;
  } | null;
  weight: { grams: number; measuredAt: Date } | null;
  targetWeightG: number | null;
  litterbox: {
    visitsToday: number;
    urinationsToday: number;
    defecationsToday: number;
    lastVisitAt: Date | null;
    lastUrinationAt: Date | null;
    lastDefecationAt: Date | null;
  };
  /** `mlToday` includes the moisture of her meals, as the band does; a meal is not a drink. */
  water: { mlToday: number; lastDrinkAt: Date | null; band: DayBounds | null };
  food: { kcalToday: number; lastMealAt: Date | null; band: DayBounds | null };
}

interface DayTotals {
  visits: number;
  urinations: number;
  defecations: number;
  ml: number;
  kcal: number;
}

interface LastTimes {
  visit: Date | null;
  urination: Date | null;
  defecation: Date | null;
  drink: Date | null;
  meal: Date | null;
}

const NO_TOTALS: DayTotals = {
  visits: 0,
  urinations: 0,
  defecations: 0,
  ml: 0,
  kcal: 0,
};

const NO_LAST_TIMES: LastTimes = {
  visit: null,
  urination: null,
  defecation: null,
  drink: null,
  meal: null,
};

/**
 * What each pet did between `from` and `until`, in one statement that seeks
 * `idx_event_pet_type_timestamp` for each pet and kind.
 */
async function loadDayTotals(
  db: Kysely<Database>,
  petIds: readonly number[],
  from: Date,
  until: Date,
): Promise<Map<number, DayTotals>> {
  const rows = await db
    .selectFrom('event')
    .select(['pet_id', 'data'])
    .where('pet_id', 'in', [...petIds])
    .where('type', 'in', [...DAILY_EVENT_TYPES])
    .where('timestamp', '>=', from)
    .where('timestamp', '<=', until)
    .execute();

  const byPet = new Map<number, DayTotals>();
  for (const row of rows) {
    if (row.pet_id == null) continue;
    const totals = byPet.get(row.pet_id) ?? { ...NO_TOTALS };
    byPet.set(row.pet_id, totals);

    const data = parseStoredEventData(row.data);
    switch (data?.type) {
      case 'litterbox_use':
        totals.visits += 1;
        if (hasUrination(data.elimination_type)) totals.urinations += 1;
        if (hasDefecation(data.elimination_type)) totals.defecations += 1;
        break;
      case 'water_intake':
        totals.ml += data.amount;
        break;
      case 'food_intake':
        totals.kcal += mealKcal(data);
        break;
    }
  }
  return byPet;
}

/** Every elimination type a litterbox visit can be stored with. */
const ELIMINATION_TYPES = StoredEliminationTypeSchema.anyOf.map(
  (literal) => literal.const,
);
const URINATING = ELIMINATION_TYPES.filter(hasUrination);
const DEFECATING = ELIMINATION_TYPES.filter(hasDefecation);

/**
 * When each pet last did each thing, at or before `until` and however long
 * ago: a correlated subquery per kind, each a backward seek on
 * `idx_event_pet_type_timestamp` that stops at the first row its filter keeps.
 */
function lastTimesQuery(
  db: Kysely<Database>,
  petIds: readonly number[],
  until: Date,
) {
  return db
    .selectFrom('pet')
    .select((eb) => {
      const latest = (type: (typeof DAILY_EVENT_TYPES)[number]) =>
        eb
          .selectFrom('event')
          .select('event.timestamp')
          .whereRef('event.pet_id', '=', 'pet.id')
          .where('event.type', '=', type)
          .where('event.timestamp', '<=', until)
          .orderBy('event.timestamp', 'desc')
          .limit(1);
      const eliminationType = sql<string>`json_extract(event.data, '$.elimination_type')`;
      return [
        'pet.id as pet_id',
        latest('food_intake').as('meal'),
        latest('water_intake')
          .where(
            sql<boolean>`json_extract(event.data, '$.source') IS NOT 'food'`,
          )
          .as('drink'),
        latest('litterbox_use').as('visit'),
        latest('litterbox_use')
          .where(eliminationType, 'in', URINATING)
          .as('urination'),
        latest('litterbox_use')
          .where(eliminationType, 'in', DEFECATING)
          .as('defecation'),
      ];
    })
    .where('pet.id', 'in', [...petIds]);
}

/** `lastTimesQuery`, read; a meal's moisture is not a drink. */
async function loadLastTimes(
  db: Kysely<Database>,
  petIds: readonly number[],
  until: Date,
): Promise<Map<number, LastTimes>> {
  const rows = await lastTimesQuery(db, petIds, until).execute();
  return new Map(
    rows.map((row) => [
      row.pet_id,
      {
        visit: row.visit,
        urination: row.urination,
        defecation: row.defecation,
        drink: row.drink,
        meal: row.meal,
      },
    ]),
  );
}

function presenceStatus(
  record: PresenceRecord | undefined,
): PetStatus['presence'] {
  if (!record) return null;
  return {
    state: record.data.state,
    context: record.data.context ?? null,
    since: record.timestamp,
  };
}

/**
 * Every open profile as of `at`: who she is, where she is, her weight, and
 * what she did since local midnight. One round of statements whose number does
 * not grow with the pets, apart from the presence seek each one costs.
 */
export async function loadPetStatuses(
  db: Kysely<Database>,
  at: ResolveAt,
): Promise<PetStatus[]> {
  const pets = await loadPetRows(db);
  if (pets.length === 0) return [];

  const petIds = pets.map((pet) => pet.id);
  const dayStart = floorToBucket(at.now, 'day', at.timezone);
  const on = formatInTimeZone(at.now, at.timezone, 'yyyy-MM-dd');

  const [
    presenceByPet,
    targetEventsByPet,
    weighInsByPet,
    reachableDevices,
    totalsByPet,
    lastTimesByPet,
  ] = await Promise.all([
    presenceAt(db, petIds, at.now),
    loadTargetEvents(db, petIds, at.now),
    loadWeighIns(db, petIds, at.now, at.now),
    loadReachableDevices(db),
    loadDayTotals(db, petIds, dayStart, at.now),
    loadLastTimes(db, petIds, at.now),
  ]);

  return pets.flatMap((pet) => {
    const presence = presenceByPet.get(pet.id);
    if (isProfileClosed(presence?.data)) return [];

    const targetEvents = targetEventsByPet.get(pet.id) ?? [];
    const weighIns = weighInsByPet.get(pet.id) ?? [];
    const targets = targetsAt(targetEvents, at.now);
    const bands = trackedBandsAt({ pet, targetEvents, weighIns }, at.now, on);
    const latestWeighIn = weighIns.at(-1);
    const totals = totalsByPet.get(pet.id) ?? NO_TOTALS;
    const last = lastTimesByPet.get(pet.id) ?? NO_LAST_TIMES;

    const status: PetStatus = {
      petId: pet.id,
      name: pet.name,
      breed: pet.breed,
      dayStart,
      sources: resolvePetFactSources({
        latestWeighIn,
        targets,
        reachableDevices,
        onRecord: { water: last.drink != null, food: last.meal != null },
      }),
      presence: presenceStatus(presence),
      weight: latestWeighIn
        ? { grams: latestWeighIn.grams, measuredAt: latestWeighIn.at }
        : null,
      targetWeightG: targets.targetWeightG,
      litterbox: {
        visitsToday: totals.visits,
        urinationsToday: totals.urinations,
        defecationsToday: totals.defecations,
        lastVisitAt: last.visit,
        lastUrinationAt: last.urination,
        lastDefecationAt: last.defecation,
      },
      water: {
        mlToday: totals.ml,
        lastDrinkAt: last.drink,
        band: bands.water ? boundsOf(bands.water) : null,
      },
      food: {
        kcalToday: totals.kcal,
        lastMealAt: last.meal,
        band: bands.food ? boundsOf(bands.food) : null,
      },
    };
    return [status];
  });
}
