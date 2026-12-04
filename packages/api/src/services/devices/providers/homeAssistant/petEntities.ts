import type { PetFactGroup } from 'shared';
import {
  petFacts,
  type PetFact,
  type PetFactAccumulation,
  type PetFactKey,
  type PetFactQuantity,
} from '../../../pets/petFacts.ts';
import type { PetStatus } from '../../../pets/petStatus.ts';
import { rounded, TIMESTAMP, type HaEntity } from './entities.ts';

interface FactLook {
  name: string;
  /** Left out where the device class draws a fitting one. */
  icon?: string;
  /** For a `state` fact: every word it can be. */
  options?: string[];
}

/** What each pet fact is called and drawn as in Home Assistant. */
const FACT_LOOKS: Record<PetFactKey, FactLook> = {
  presence: {
    name: 'Presence',
    icon: 'mdi:cat',
    options: ['home', 'outside', 'away'],
  },
  presence_since: { name: 'Presence since' },
  weight: { name: 'Weight' },
  target_weight: { name: 'Target weight', icon: 'mdi:target' },
  litterbox_visits_today: { name: 'Litterbox visits today', icon: 'mdi:paw' },
  urinations_today: { name: 'Urinations today', icon: 'mdi:water-outline' },
  defecations_today: { name: 'Defecations today', icon: 'mdi:emoticon-poop' },
  last_litterbox_visit: { name: 'Last litterbox visit' },
  last_urination: { name: 'Last urination' },
  last_defecation: { name: 'Last defecation' },
  water_today: { name: 'Water today', icon: 'mdi:cup-water' },
  last_drink: { name: 'Last drink' },
  water_target_minimum: { name: 'Water target minimum', icon: 'mdi:cup-water' },
  water_target_maximum: { name: 'Water target maximum', icon: 'mdi:cup-water' },
  food_today: { name: 'Food today', icon: 'mdi:food-drumstick' },
  last_meal: { name: 'Last meal' },
  food_target_minimum: {
    name: 'Food target minimum',
    icon: 'mdi:food-drumstick',
  },
  food_target_maximum: {
    name: 'Food target maximum',
    icon: 'mdi:food-drumstick',
  },
};

/** The unit and device class each quantity is published with. */
const QUANTITY_CONFIG: Record<PetFactQuantity, Record<string, unknown>> = {
  state: { device_class: 'enum' },
  timestamp: TIMESTAMP,
  weight: { device_class: 'weight', unit_of_measurement: 'kg' },
  volume: { device_class: 'volume', unit_of_measurement: 'mL' },
  // No device class: `energy` would offer a cat's dinner to the Energy dashboard.
  energy: { unit_of_measurement: 'kcal' },
  count: {},
};

/**
 * A daily total says when it last started again, which is what lets Home
 * Assistant's statistics treat the drop to zero as a new day and not a loss.
 */
const ACCUMULATION_CONFIG: Record<
  PetFactAccumulation,
  Record<string, string>
> = {
  level: { state_class: 'measurement' },
  daily_total: {
    state_class: 'total',
    last_reset_value_template: '{{ value_json.day_start }}',
  },
};

/** A sum of sips carries floating-point residue no dashboard should show. */
const VOLUME_DECIMALS = 1;

const isoOf = (value: unknown): unknown =>
  value instanceof Date ? value.toISOString() : value;

function published(value: PetFact['value'], quantity: PetFactQuantity) {
  if (typeof value === 'number' && quantity === 'volume') {
    return rounded(value, VOLUME_DECIMALS);
  }
  return isoOf(value);
}

function factEntity(fact: PetFact): HaEntity {
  const look = FACT_LOOKS[fact.key];
  return {
    key: fact.key,
    platform: 'sensor',
    name: look.name,
    config: {
      ...QUANTITY_CONFIG[fact.quantity],
      ...(fact.accumulation ? ACCUMULATION_CONFIG[fact.accumulation] : {}),
      ...(look.icon ? { icon: look.icon } : {}),
      ...(look.options ? { options: look.options } : {}),
    },
    value: published(fact.value, fact.quantity),
    ...(fact.attributes
      ? {
          attributes: Object.fromEntries(
            Object.entries(fact.attributes).map(([key, value]) => [
              key,
              isoOf(value),
            ]),
          ),
        }
      : {}),
  };
}

/** The entities a pet is announced with: one per fact `petFacts` publishes. */
export function petEntities(
  status: PetStatus,
  heldBack: ReadonlySet<PetFactGroup>,
): HaEntity[] {
  return petFacts(status, heldBack).map(factEntity);
}
