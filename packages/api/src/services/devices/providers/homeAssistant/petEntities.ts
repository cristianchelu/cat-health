import type { PetFactGroup } from 'shared';
import type { PetStatus } from '../../../pets/petStatus.ts';
import { isoOrNull, rounded, TIMESTAMP, type HaEntity } from './entities.ts';

/**
 * A count or amount for the day so far. It is a total that starts again at
 * local midnight, and says when it last did, which is what lets Home
 * Assistant's statistics treat the drop to zero as a new day and not a loss.
 */
const DAILY_TOTAL = {
  state_class: 'total',
  last_reset_value_template: '{{ value_json.day_start }}',
};

const WEIGHT = { device_class: 'weight', unit_of_measurement: 'kg' };
const kilograms = (grams: number) => grams / 1000;
const WATER = { device_class: 'volume', unit_of_measurement: 'mL' };
/** No device class: `energy` would offer a cat's dinner to the Energy dashboard. */
const FOOD = { unit_of_measurement: 'kcal' };

function presenceEntities(status: PetStatus): HaEntity[] {
  const presence = status.presence;
  return [
    {
      key: 'presence',
      platform: 'sensor',
      name: 'Presence',
      config: { device_class: 'enum', options: ['home', 'outside', 'away'] },
      value: presence?.state ?? null,
      attributes: { context: presence?.context ?? null },
    },
    {
      key: 'presence_since',
      platform: 'sensor',
      name: 'Presence since',
      config: TIMESTAMP,
      value: isoOrNull(presence?.since ?? null),
    },
  ];
}

function weightEntities(status: PetStatus): HaEntity[] {
  const entities: HaEntity[] = [
    {
      key: 'weight',
      platform: 'sensor',
      name: 'Weight',
      config: { ...WEIGHT, state_class: 'measurement' },
      value: status.weight ? kilograms(status.weight.grams) : null,
      attributes: { measured_at: isoOrNull(status.weight?.measuredAt ?? null) },
    },
  ];
  if (status.targetWeightG != null) {
    entities.push({
      key: 'target_weight',
      platform: 'sensor',
      name: 'Target weight',
      config: WEIGHT,
      value: kilograms(status.targetWeightG),
    });
  }
  return entities;
}

function litterboxEntities(status: PetStatus): HaEntity[] {
  const { litterbox } = status;
  const count = (key: string, name: string, value: number): HaEntity => ({
    key,
    platform: 'sensor',
    name,
    config: DAILY_TOTAL,
    value,
  });
  const last = (key: string, name: string, at: Date | null): HaEntity => ({
    key,
    platform: 'sensor',
    name,
    config: TIMESTAMP,
    value: isoOrNull(at),
  });
  return [
    count(
      'litterbox_visits_today',
      'Litterbox visits today',
      litterbox.visitsToday,
    ),
    count('urinations_today', 'Urinations today', litterbox.urinationsToday),
    count('defecations_today', 'Defecations today', litterbox.defecationsToday),
    last('last_litterbox_visit', 'Last litterbox visit', litterbox.lastVisitAt),
    last('last_urination', 'Last urination', litterbox.lastUrinationAt),
    last('last_defecation', 'Last defecation', litterbox.lastDefecationAt),
  ];
}

/** A day's intake, when it last happened, and the band it is judged against. */
function intakeEntities(
  prefix: 'water' | 'food',
  label: string,
  lastKey: string,
  lastName: string,
  unit: Record<string, unknown>,
  intake: {
    today: number;
    lastAt: Date | null;
    band: { lower: number; upper: number } | null;
  },
): HaEntity[] {
  const entities: HaEntity[] = [
    {
      key: `${prefix}_today`,
      platform: 'sensor',
      name: `${label} today`,
      config: { ...unit, ...DAILY_TOTAL },
      value: intake.today,
    },
    {
      key: lastKey,
      platform: 'sensor',
      name: lastName,
      config: TIMESTAMP,
      value: isoOrNull(intake.lastAt),
    },
  ];
  if (intake.band) {
    entities.push(
      {
        key: `${prefix}_target_minimum`,
        platform: 'sensor',
        name: `${label} target minimum`,
        config: unit,
        value: intake.band.lower,
      },
      {
        key: `${prefix}_target_maximum`,
        platform: 'sensor',
        name: `${label} target maximum`,
        config: unit,
        value: intake.band.upper,
      },
    );
  }
  return entities;
}

/**
 * The entities a pet is announced with. A group contributes only when
 * `status.sources` says something feeds it and the account does not hold it
 * back, so nothing announced can sit at unknown for want of hardware.
 */
export function petEntities(
  status: PetStatus,
  heldBack: ReadonlySet<PetFactGroup>,
  photoTopic: string,
): HaEntity[] {
  const wanted = (group: PetFactGroup) =>
    status.sources[group] !== null && !heldBack.has(group);

  const entities: HaEntity[] = [];
  if (wanted('presence')) entities.push(...presenceEntities(status));
  if (wanted('weight')) entities.push(...weightEntities(status));
  if (wanted('litterbox')) entities.push(...litterboxEntities(status));
  if (wanted('water')) {
    entities.push(
      ...intakeEntities('water', 'Water', 'last_drink', 'Last drink', WATER, {
        today: rounded(status.water.mlToday, 1),
        lastAt: status.water.lastDrinkAt,
        band: status.water.band,
      }),
    );
  }
  if (wanted('food')) {
    entities.push(
      ...intakeEntities('food', 'Food', 'last_meal', 'Last meal', FOOD, {
        today: status.food.kcalToday,
        lastAt: status.food.lastMealAt,
        band: status.food.band,
      }),
    );
  }
  if (wanted('photo') && status.avatar) {
    entities.push({
      key: 'photo',
      platform: 'image',
      name: 'Photo',
      config: {
        image_topic: photoTopic,
        content_type: status.avatar.contentType,
      },
    });
  }
  return entities;
}
