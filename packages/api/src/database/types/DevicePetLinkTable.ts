import { Insertable, Selectable } from 'kysely';

/** One device-scoped link: the device's own id for a pet, and ours. */
export interface DevicePetLinkTable {
  device_id: number;
  external_pet_id: string;
  pet_id: number;
}

export type DevicePetLink = Selectable<DevicePetLinkTable>;
export type NewDevicePetLink = Insertable<DevicePetLinkTable>;
