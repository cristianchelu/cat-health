import type { TFunction } from 'i18next';
import { SurePetBowlType, SurePetFoodType } from 'shared';

import type { CoarseFoodGroup } from '@/components/food-picker/foodGroups';
import type { TranslationKey } from '@/lib/translationKey';

/**
 * What a bowl says it holds, in this app's vocabulary. Undefined when the
 * feeder has not been told — which is a real state, not a default to dry.
 */
function surePetFoodTypeHint(
  foodType: number | undefined,
): CoarseFoodGroup | undefined {
  if (foodType === SurePetFoodType.WET) return 'wet';
  if (foodType === SurePetFoodType.DRY) return 'dry';
  return undefined;
}

const TRAINING_MODE_KEYS: Partial<Record<number, TranslationKey>> = {
  0: 'devices.feeder.training_mode_off',
  1: 'devices.feeder.training_mode_step_1',
  2: 'devices.feeder.training_mode_step_2',
  3: 'devices.feeder.training_mode_step_3',
  4: 'devices.feeder.training_mode_step_4',
};

const CLOSE_DELAY_KEYS: Partial<Record<number, TranslationKey>> = {
  0: 'devices.feeder.lid_close_faster',
  4: 'devices.feeder.lid_close_normal',
  20: 'devices.feeder.lid_close_slower',
};

export function formatTrainingMode(value: number, t: TFunction): string {
  const key = TRAINING_MODE_KEYS[value];
  if (key) {
    return t(key);
  }
  return t('devices.feeder.training_mode_unknown', { value });
}

export function formatCloseDelay(value: number, t: TFunction): string {
  const key = CLOSE_DELAY_KEYS[value];
  if (key) {
    return t(key);
  }
  return t('devices.feeder.lid_close_seconds', { seconds: value });
}

export function getBowlLabel(
  bowl: { position?: number },
  index: number,
  bowlType: number | undefined,
  t: TFunction,
): string {
  if (bowlType === SurePetBowlType.LARGE) {
    return t('devices.feeder.bowl_single');
  }
  if (bowlType === SurePetBowlType.TWO_SMALL) {
    const position = bowl.position ?? index;
    if (position === 0) {
      return t('devices.feeder.bowl_left');
    }
    if (position === 1) {
      return t('devices.feeder.bowl_right');
    }
  }
  return t('devices.feeder.bowl_label', { number: index + 1 });
}

export function formatFoodTypeSubtitle(
  foodType: number | undefined,
  t: TFunction,
): string | undefined {
  const hint = surePetFoodTypeHint(foodType);
  if (hint === 'wet') return t('devices.feeder.food_wet');
  if (hint === 'dry') return t('devices.feeder.food_dry');
  return undefined;
}
