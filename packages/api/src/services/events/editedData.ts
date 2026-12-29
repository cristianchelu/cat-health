import type { Kysely } from 'kysely';
import { overrideWaterAmount, type EventDataChangesDTO } from 'shared';

import type { Database } from '../../database/index.ts';
import { parseStoredEventData } from '../../database/types/storedEventData.ts';
import type { EventData } from '../../domain/events.ts';
import { segmentsAs } from '../devices/providers/esphome/persistedLitterboxSegments.ts';
import { deriveMealNutrients } from '../food/enrichFoodIntake.ts';

/** Changes that do not fit the event. Fastify answers it by its `statusCode`. */
export class EventChangesRefused extends Error {
  readonly statusCode = 409;

  constructor(message: string) {
    super(message);
    this.name = 'EventChangesRefused';
  }
}

/**
 * An event's `data` with a person's `changes` on it, and what follows from
 * them: the split of a drink, the nutrients of a meal, and what the segments of
 * a visit are called.
 */
export async function editedData(
  db: Kysely<Database>,
  current: EventData,
  changes: EventDataChangesDTO,
): Promise<EventData> {
  const data = withChanges(current, changes);

  if (data.type === 'litterbox_use' && current.type === 'litterbox_use') {
    const typeChanged = data.elimination_type !== current.elimination_type;
    return typeChanged && data.segments
      ? { ...data, segments: segmentsAs(data.elimination_type, data.segments) }
      : data;
  }
  if (data.type === 'water_intake' && current.type === 'water_intake') {
    return data.amount === current.amount
      ? data
      : overrideWaterAmount(data, data.amount);
  }
  if (data.type === 'food_intake') {
    return deriveMealNutrients(
      db,
      data,
      current.type === 'food_intake' ? current.amount : undefined,
    );
  }
  return data;
}

function withChanges(
  current: EventData,
  changes: EventDataChangesDTO,
): EventData {
  const merged: Record<string, unknown> =
    changes.type === current.type ? { ...current, ...changes } : { ...changes };
  if (merged.food_id === null) {
    delete merged.food_id;
    delete merged.nutrients;
  }

  const data = parseStoredEventData(merged);
  if (!data) {
    throw new EventChangesRefused(
      `These changes to a ${current.type} event do not make a whole ${changes.type}`,
    );
  }
  return data;
}
