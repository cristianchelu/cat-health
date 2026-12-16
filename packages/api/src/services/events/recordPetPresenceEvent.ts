import type { Kysely } from 'kysely';
import type { Database } from '../../database/index.ts';
import type { NewEvent } from '../../database/types/EventTable.ts';
import type { PetPresenceEventData } from '../../domain/events.ts';
import type { EventAttributionSourceDTO } from 'shared';
import { attributionColumns } from '../../domain/eventAttribution.ts';

export interface RecordPetPresenceEventDeps {
  db: Kysely<Database>;
}

export interface RecordPetPresenceEventInput {
  petId: number;
  data: PetPresenceEventData;
  timestamp?: Date;
  /** Presence is something a person records, unless a caller knows better. */
  attributed_by?: EventAttributionSourceDTO;
}

export async function recordPetPresenceEvent(
  deps: RecordPetPresenceEventDeps,
  input: RecordPetPresenceEventInput,
): Promise<number> {
  const timestamp = input.timestamp ?? new Date();

  const event: NewEvent<PetPresenceEventData> = {
    ...attributionColumns('pet', input.petId, input.attributed_by ?? 'manual'),
    device_id: null,
    parent_event_id: null,
    timestamp,
    recorded_at: new Date(),
    data: input.data,
    raw_data: null,
    // A person entered it, so it is reviewed as it lands.
    human_reviewed: true,
  };

  const inserted = await deps.db
    .insertInto('event')
    .values(event)
    .returning(['id'])
    .executeTakeFirstOrThrow();

  return inserted.id;
}
