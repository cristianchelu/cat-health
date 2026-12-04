import type { PetFactGroup } from 'shared';
import type { PetStatus } from './petStatus.ts';

export type PetFactKey =
  | 'presence'
  | 'presence_since'
  | 'weight'
  | 'target_weight'
  | 'litterbox_visits_today'
  | 'urinations_today'
  | 'defecations_today'
  | 'last_litterbox_visit'
  | 'last_urination'
  | 'last_defecation'
  | 'water_today'
  | 'last_drink'
  | 'water_target_minimum'
  | 'water_target_maximum'
  | 'food_today'
  | 'last_meal'
  | 'food_target_minimum'
  | 'food_target_maximum';

/**
 * What a fact holds. Each quantity has one unit: `weight` is kilograms,
 * `volume` millilitres, `energy` kilocalories; `state` is a word.
 */
export type PetFactQuantity =
  | 'state'
  | 'timestamp'
  | 'weight'
  | 'volume'
  | 'energy'
  | 'count';

/**
 * How successive values relate: a `level` is a reading as it stands, a
 * `daily_total` starts again at the household's midnight (`PetStatus.dayStart`).
 * Left out for values that are not readings, such as a target.
 */
export type PetFactAccumulation = 'level' | 'daily_total';

/** One thing known about a pet, in the app's terms, for whoever mirrors it elsewhere. */
export interface PetFact {
  key: PetFactKey;
  group: PetFactGroup;
  quantity: PetFactQuantity;
  accumulation?: PetFactAccumulation;
  /** Null when it is not known yet. */
  value: number | string | Date | null;
  /** Metadata beside the value, never a value of its own. */
  attributes?: Record<string, unknown>;
}

const kilograms = (grams: number) => grams / 1000;

function presenceFacts(status: PetStatus): PetFact[] {
  const { presence } = status;
  return [
    {
      key: 'presence',
      group: 'presence',
      quantity: 'state',
      value: presence?.state ?? null,
      attributes: { context: presence?.context ?? null },
    },
    {
      key: 'presence_since',
      group: 'presence',
      quantity: 'timestamp',
      value: presence?.since ?? null,
    },
  ];
}

function weightFacts(status: PetStatus): PetFact[] {
  const facts: PetFact[] = [
    {
      key: 'weight',
      group: 'weight',
      quantity: 'weight',
      accumulation: 'level',
      value: status.weight ? kilograms(status.weight.grams) : null,
      attributes: { measured_at: status.weight?.measuredAt ?? null },
    },
  ];
  if (status.targetWeightG != null) {
    facts.push({
      key: 'target_weight',
      group: 'weight',
      quantity: 'weight',
      value: kilograms(status.targetWeightG),
    });
  }
  return facts;
}

function litterboxFacts(status: PetStatus): PetFact[] {
  const { litterbox } = status;
  const count = (key: PetFactKey, value: number): PetFact => ({
    key,
    group: 'litterbox',
    quantity: 'count',
    accumulation: 'daily_total',
    value,
  });
  const last = (key: PetFactKey, at: Date | null): PetFact => ({
    key,
    group: 'litterbox',
    quantity: 'timestamp',
    value: at,
  });
  return [
    count('litterbox_visits_today', litterbox.visitsToday),
    count('urinations_today', litterbox.urinationsToday),
    count('defecations_today', litterbox.defecationsToday),
    last('last_litterbox_visit', litterbox.lastVisitAt),
    last('last_urination', litterbox.lastUrinationAt),
    last('last_defecation', litterbox.lastDefecationAt),
  ];
}

/** A day's intake, when it last happened, and the band it is judged against. */
function intakeFacts(
  group: 'water' | 'food',
  quantity: 'volume' | 'energy',
  keys: {
    today: PetFactKey;
    last: PetFactKey;
    minimum: PetFactKey;
    maximum: PetFactKey;
  },
  intake: {
    today: number;
    lastAt: Date | null;
    band: { lower: number; upper: number } | null;
  },
): PetFact[] {
  const facts: PetFact[] = [
    {
      key: keys.today,
      group,
      quantity,
      accumulation: 'daily_total',
      value: intake.today,
    },
    { key: keys.last, group, quantity: 'timestamp', value: intake.lastAt },
  ];
  if (intake.band) {
    facts.push(
      { key: keys.minimum, group, quantity, value: intake.band.lower },
      { key: keys.maximum, group, quantity, value: intake.band.upper },
    );
  }
  return facts;
}

/**
 * Everything published about a pet. A group contributes only when
 * `status.sources` says something feeds it and it is not held back, so no
 * fact sits at unknown for want of hardware.
 */
export function petFacts(
  status: PetStatus,
  heldBack: ReadonlySet<PetFactGroup>,
): PetFact[] {
  const wanted = (group: PetFactGroup) =>
    status.sources[group] !== null && !heldBack.has(group);

  const facts: PetFact[] = [];
  if (wanted('presence')) facts.push(...presenceFacts(status));
  if (wanted('weight')) facts.push(...weightFacts(status));
  if (wanted('litterbox')) facts.push(...litterboxFacts(status));
  if (wanted('water')) {
    facts.push(
      ...intakeFacts(
        'water',
        'volume',
        {
          today: 'water_today',
          last: 'last_drink',
          minimum: 'water_target_minimum',
          maximum: 'water_target_maximum',
        },
        {
          today: status.water.mlToday,
          lastAt: status.water.lastDrinkAt,
          band: status.water.band,
        },
      ),
    );
  }
  if (wanted('food')) {
    facts.push(
      ...intakeFacts(
        'food',
        'energy',
        {
          today: 'food_today',
          last: 'last_meal',
          minimum: 'food_target_minimum',
          maximum: 'food_target_maximum',
        },
        {
          today: status.food.kcalToday,
          lastAt: status.food.lastMealAt,
          band: status.food.band,
        },
      ),
    );
  }
  return facts;
}
