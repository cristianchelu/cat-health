import {
  COARSE_FOOD_GROUP_BY_TYPE,
  coarseFoodGroup,
  type CoarseFoodGroup,
  type FoodIntakeFoodTypeDTO,
  type FoodTypeDTO,
  type GetFoodDTO,
} from 'shared';

export function foodTypesForGroup(group: CoarseFoodGroup): FoodTypeDTO[] {
  return (Object.keys(COARSE_FOOD_GROUP_BY_TYPE) as FoodTypeDTO[]).filter(
    (type) => COARSE_FOOD_GROUP_BY_TYPE[type] === group,
  );
}

/** The `food_type` a logged intake event carries for this food. */
export function intakeFoodType(food: GetFoodDTO | null): FoodIntakeFoodTypeDTO {
  return food ? coarseFoodGroup(food.food_type) : 'unknown';
}

/**
 * Calorie density per kilogram — how pet food labels state it, and how you
 * would compare two bags. Per gram would be a fraction under one for wet
 * food, which is neither how it is printed nor easy to read at a glance.
 */
export function kcalPerKilogram(food: GetFoodDTO): number | null {
  if (food.calories_per_100g == null) return null;
  return Math.round(food.calories_per_100g * 10);
}

/** kcal for a portion, or null when the food has no calorie density. */
export function kcalForAmount(food: GetFoodDTO, grams: number): number | null {
  if (food.calories_per_100g == null) return null;
  return (grams * food.calories_per_100g) / 100;
}
