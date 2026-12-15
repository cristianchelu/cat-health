import type { Kysely } from 'kysely';
import type { Database } from '../../database/index.ts';
import type { NewEvent } from '../../database/types/EventTable.ts';
import type { EventData, ProviderDataFor } from '../../domain/events.ts';
import type { EventBus } from '../devices/EventBus.ts';
import type { EventAttributionSourceDTO, EventCauseDTO } from 'shared';
import { attributionColumns } from '../../domain/eventAttribution.ts';

/** A device event's insert, with the fields publishing reads made definite. */
type DeviceEventRow = NewEvent & { device_id: number; timestamp: Date };

export interface RecordDeviceEventDeps {
  db: Kysely<Database>;
  eventBus: EventBus;
}

export interface RecordDeviceEventInput {
  deviceId: number;
  data: EventData;
  timestamp?: Date;
  pet_id?: number | null;
  /**
   * What caused the event, when the caller knows something a `pet_id` cannot
   * say — a person filling a bowl, an untagged animal at the feeder. Omitted,
   * it stays the historical behaviour: `pet` when a `pet_id` came with it,
   * `unknown` otherwise.
   */
  caused_by?: EventCauseDTO;
  /**
   * How this device knows which pet. Required alongside a `pet_id` so a caller
   * cannot claim an identification without saying what it rests on; leave both
   * unset for the unresolved events most device paths produce.
   */
  attributed_by?: EventAttributionSourceDTO;
  raw_data?: Buffer | null;
  human_verified?: boolean;
}

export async function recordDeviceEvent(
  deps: RecordDeviceEventDeps,
  input: RecordDeviceEventInput,
): Promise<number> {
  const row = deviceEventRow(input);
  const inserted = await deps.db
    .insertInto('event')
    .values(row)
    .returning(['id'])
    .executeTakeFirstOrThrow();

  publishDeviceEvent(deps, row, inserted.id);
  return inserted.id;
}

export interface RecordExternalDeviceEventInput<
  D extends EventData,
> extends RecordDeviceEventInput {
  data: D;
  /** The source's key for the record, unique per device. */
  external_id: string;
  provider_data?: ProviderDataFor<D>;
}

/**
 * Stores a device event its source names, at most once per device and key.
 * Returns null, and publishes nothing, when that record is already stored.
 */
export async function recordExternalDeviceEvent<D extends EventData>(
  deps: RecordDeviceEventDeps,
  input: RecordExternalDeviceEventInput<D>,
): Promise<number | null> {
  const row: DeviceEventRow = {
    ...deviceEventRow(input),
    external_id: input.external_id,
    provider_data: input.provider_data ?? null,
  };
  const inserted = await deps.db
    .insertInto('event')
    .values(row)
    .onConflict((oc) =>
      oc
        .columns(['device_id', 'external_id'])
        .where('external_id', 'is not', null)
        .doNothing(),
    )
    .returning(['id'])
    .executeTakeFirst();
  if (!inserted) return null;

  publishDeviceEvent(deps, row, inserted.id);
  return inserted.id;
}

/** The device's event stored for a source record, by `external_id`. */
export async function findDeviceEventByExternalId(
  db: Kysely<Database>,
  deviceId: number,
  externalId: string,
): Promise<{ id: number; pet_id: number | null } | undefined> {
  return await db
    .selectFrom('event')
    .select(['id', 'pet_id'])
    .where('device_id', '=', deviceId)
    .where('external_id', '=', externalId)
    .executeTakeFirst();
}

function deviceEventRow(input: RecordDeviceEventInput): DeviceEventRow {
  // An explicit cause wins; without one a `pet_id` means `pet` and its absence
  // means nobody has decided yet. `attributionColumns` drops the `pet_id` on
  // any non-pet cause, so a caller cannot trip the DB CHECK by passing both.
  const cause: EventCauseDTO =
    input.caused_by ?? (input.pet_id != null ? 'pet' : 'unknown');

  return {
    ...attributionColumns(
      cause,
      input.pet_id ?? null,
      cause === 'unknown' ? null : (input.attributed_by ?? null),
    ),
    device_id: input.deviceId,
    timestamp: input.timestamp ?? new Date(),
    recorded_at: new Date(),
    data: input.data,
    raw_data: input.raw_data ?? null,
    human_verified: input.human_verified ?? false,
  };
}

function publishDeviceEvent(
  deps: RecordDeviceEventDeps,
  row: DeviceEventRow,
  eventId: number,
): void {
  deps.eventBus.publish('device.event', {
    deviceId: row.device_id,
    eventId,
    type: row.data.type,
    data: row.data,
    timestamp: row.timestamp,
  });
}
