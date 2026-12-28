import type { FoodNutrientsDTO, FoodTypeDTO } from 'shared';
import {
  COARSE_FOOD_GROUP_BY_TYPE,
  parseFoodNutrients,
  parseFeederFoodCompartments,
} from 'shared';
import type { Food } from '../../database/types/FoodTable.ts';
import type {
  FoodIntakeEventData,
  FoodIntakeFoodType,
} from '../../domain/events.ts';
import type { Insertable, Kysely } from 'kysely';
import type { Database } from '../../database/index.ts';
import type { Event, EventTable } from '../../database/types/EventTable.ts';
import type { EventAttributionColumns } from '../../domain/eventAttribution.ts';
import { parseStoredEventData } from '../../database/types/storedEventData.ts';

/** A food's nutrients, whether the row hands them back parsed or as JSON text. */
export function readFoodNutrients(food: Food): FoodNutrientsDTO | null {
  if (typeof food.nutrients === 'string') {
    return parseFoodNutrients(JSON.parse(food.nutrients));
  }
  return parseFoodNutrients(food.nutrients);
}

export function calculateNutrientsFromFood(
  amount: number,
  food: Food,
): Record<string, number> {
  const nutrients: Record<string, number> = {};
  const nutrientsArray = readFoodNutrients(food);

  if (food.moisture_percent != null) {
    nutrients.moisture_ml = amount * (food.moisture_percent / 100);
  }
  if (food.calories_per_100g != null) {
    nutrients.calories = amount * (food.calories_per_100g / 100);
  }
  if (nutrientsArray && Array.isArray(nutrientsArray)) {
    for (const item of nutrientsArray) {
      const { nutrient, unit, value } = item;
      if (value == null || typeof value !== 'number') continue;
      if (unit === 'percent') {
        nutrients[`${nutrient}_g`] = amount * (value / 100);
      } else if (unit === 'g') {
        nutrients[`${nutrient}_g`] = amount * (value / 100);
      } else if (unit === 'mg') {
        nutrients[`${nutrient}_mg`] = amount * (value / 100);
      }
    }
  }
  return nutrients;
}

export function foodCatalogTypeToIntakeType(
  foodType: FoodTypeDTO,
): FoodIntakeFoodType {
  return COARSE_FOOD_GROUP_BY_TYPE[foodType] ?? 'unknown';
}

export function resolveFoodIdForCompartment(
  config: unknown,
  compartmentId: string,
): number | undefined {
  return parseFeederFoodCompartments(config).get(compartmentId);
}

export function enrichFoodIntakeEventData(
  base: FoodIntakeEventData,
  food: Food,
): FoodIntakeEventData {
  const identified = {
    ...base,
    food_id: food.id,
    food_type: foodCatalogTypeToIntakeType(food.food_type),
  };
  // Nutrients are grams-derived. Scale-less intakes (duration only, no
  // weighed amount) carry no grams, so there is nothing to compute — keep the
  // food identity but leave nutrients untouched.
  if (base.amount == null) return identified;

  const nutrients = calculateNutrientsFromFood(base.amount, food);
  return {
    ...identified,
    nutrients: {
      ...base.nutrients,
      ...nutrients,
    },
  };
}

/**
 * The meal with the nutrients its grams and food now give, for a write that
 * changed either. Nothing else may call it: a note, a review or an undo says
 * nothing about nutrition, and re-deriving there would let a later edit of the
 * food rewrite a past meal.
 *
 * - A food row with nutrition data: recomputed outright, never merged, since a
 *   merge would keep keys of a food that was swapped out.
 * - No such row, and the amount moved from `previousAmount`: scaled. Every term
 *   of `calculateNutrientsFromFood` is amount times a constant, so the ratio is
 *   the recomputation. 0 g drops the nutrients: zeros would read as a
 *   measurement, and nothing scales back up from them.
 * - Otherwise: as the meal already says.
 */
export async function deriveMealNutrients(
  db: Kysely<Database>,
  meal: FoodIntakeEventData,
  previousAmount?: number,
): Promise<FoodIntakeEventData> {
  const food =
    typeof meal.food_id === 'number'
      ? await db
          .selectFrom('food')
          .selectAll()
          .where('id', '=', meal.food_id)
          .executeTakeFirst()
      : undefined;
  // The catalog's coarse type holds even for a name-only food row.
  const linked = food
    ? {
        ...meal,
        food_id: food.id,
        food_type: foodCatalogTypeToIntakeType(food.food_type),
      }
    : meal;
  const computed =
    food && meal.amount != null
      ? calculateNutrientsFromFood(meal.amount, food)
      : undefined;

  if (computed && Object.keys(computed).length > 0) {
    return { ...linked, nutrients: computed };
  }
  if (linked.nutrients == null) return linked;
  if (meal.amount === 0) {
    const dropped = { ...linked };
    delete dropped.nutrients;
    return dropped;
  }
  if (
    previousAmount == null ||
    previousAmount <= 0 ||
    meal.amount == null ||
    meal.amount === previousAmount
  ) {
    return linked;
  }
  const ratio = meal.amount / previousAmount;
  return {
    ...linked,
    nutrients: Object.fromEntries(
      Object.entries(linked.nutrients).map(([key, value]) => [
        key,
        value * ratio,
      ]),
    ),
  };
}

/** The columns of a stored meal its moisture row copies. */
type StoredMeal = Pick<
  Event,
  | 'id'
  | 'pet_id'
  | 'caused_by'
  | 'attributed_by'
  | 'timestamp'
  | 'timestamp_precision'
  | 'deleted_at'
>;

/**
 * Makes a stored meal's moisture row (the `water_intake` child with `source:
 * 'food'`) agree with the meal, in the transaction that wrote the meal. It
 * takes the meal's attribution, so a meal that turns out to be a person's stops
 * counting as the cat's water. Its `amount` is only brought in line when the
 * write could have moved it; the row then comes and goes with the moisture.
 */
export async function syncMealMoisture(
  db: Kysely<Database>,
  meal: StoredMeal,
  data: FoodIntakeEventData,
  { amount: syncAmount }: { amount: boolean },
): Promise<void> {
  const { pet_id, caused_by, attributed_by } = meal;
  const attribution = { pet_id, caused_by, attributed_by };
  const children = await db
    .selectFrom('event_record')
    .select(['id', 'data', 'pet_id', 'caused_by', 'attributed_by'])
    .where('parent_event_id', '=', meal.id)
    .execute();
  const moisture = children.flatMap(({ data: childData, ...child }) => {
    const parsed = parseStoredEventData(childData);
    return parsed?.type === 'water_intake' && parsed.source === 'food'
      ? [{ ...child, data: parsed }]
      : [];
  })[0];

  const moistureMl = data.nutrients?.moisture_ml ?? 0;
  if (!moisture) {
    if (!syncAmount || moistureMl <= 0) return;
    await db
      .insertInto('event_record')
      .values({
        ...buildMoistureChildEventValues({
          parentEventId: meal.id,
          attribution,
          timestamp: meal.timestamp,
          moistureMl,
        }),
        timestamp_precision: meal.timestamp_precision,
        deleted_at: meal.deleted_at,
      })
      .execute();
    return;
  }

  if (syncAmount && moistureMl <= 0) {
    await db.deleteFrom('event_record').where('id', '=', moisture.id).execute();
    return;
  }

  const amount = syncAmount ? moistureMl : moisture.data.amount;
  if (
    moisture.data.amount === amount &&
    moisture.pet_id === pet_id &&
    moisture.caused_by === caused_by &&
    moisture.attributed_by === attributed_by
  ) {
    return;
  }
  await db
    .updateTable('event_record')
    .set({ ...attribution, data: { ...moisture.data, amount } })
    .where('id', '=', moisture.id)
    .execute();
}

export function buildMoistureChildEventValues(options: {
  parentEventId: number;
  /** Mirrors the parent meal: moisture from food nobody ate isn't a cat's water. */
  attribution: EventAttributionColumns;
  timestamp: Date;
  moistureMl: number;
}): Insertable<EventTable> {
  return {
    parent_event_id: options.parentEventId,
    ...options.attribution,
    device_id: null,
    timestamp: options.timestamp,
    recorded_at: new Date(),
    data: {
      type: 'water_intake',
      amount: options.moistureMl,
      source: 'food',
    },
    raw_data: null,
  };
}
