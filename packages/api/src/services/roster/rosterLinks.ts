import { Type } from '@fastify/type-provider-typebox';
import type { Kysely } from 'kysely';
import {
  type DevicePetLinkDTO,
  type PetLinkScope,
  ProviderPetLinkSchema,
  parseWithSchema,
} from 'shared';

import type { Database } from '../../database/index.ts';
import type { ProviderListing } from '../devices/types.ts';
import type { RosterLink } from './planRoster.ts';

const AccountPetLinksSchema = Type.Object({
  pet_links: Type.Array(ProviderPetLinkSchema),
});

/** A device, with what its links depend on. */
export interface LinkedDevice {
  id: number;
  scope: PetLinkScope;
  accountConfig: unknown;
}

/**
 * A link write the guard refuses. It carries an HTTP `statusCode`, so a route
 * lets it propagate.
 */
export class PetLinkWriteRefused extends Error {
  readonly statusCode: 400 | 409;

  constructor(statusCode: 400 | 409, message: string) {
    super(message);
    this.name = 'PetLinkWriteRefused';
    this.statusCode = statusCode;
  }
}

/** The device and where its provider keeps links; undefined when it does not exist. */
export async function loadLinkedDevice(
  db: Kysely<Database>,
  providers: readonly ProviderListing[],
  deviceId: number,
): Promise<LinkedDevice | undefined> {
  const row = await db
    .selectFrom('device')
    .innerJoin(
      'provider_account',
      'device.provider_account_id',
      'provider_account.id',
    )
    .select(['provider_account.provider', 'provider_account.config'])
    .where('device.id', '=', deviceId)
    .executeTakeFirst();
  if (!row) return undefined;
  const listing = providers.find(
    (candidate) => candidate.name === row.provider,
  );
  return {
    id: deviceId,
    scope: listing?.capabilities.pet_link_scope ?? 'account',
    accountConfig: row.config,
  };
}

/** A device's links, from its account or its own table as its provider keeps them. */
export async function loadRosterLinks(
  db: Kysely<Database>,
  device: LinkedDevice,
): Promise<RosterLink[]> {
  if (device.scope === 'account') {
    const config = parseWithSchema(AccountPetLinksSchema, device.accountConfig);
    return (config?.pet_links ?? []).map((link) => ({
      externalPetId: link.external_pet_id,
      petId: link.pet_id,
    }));
  }
  const rows = await db
    .selectFrom('device_pet_link')
    .select(['external_pet_id', 'pet_id'])
    .where('device_id', '=', device.id)
    .orderBy('external_pet_id')
    .execute();
  return rows.map((row) => ({
    externalPetId: row.external_pet_id,
    petId: row.pet_id,
  }));
}

const hasDuplicates = (values: readonly (string | number)[]) =>
  new Set(values).size !== values.length;

/**
 * Replace every link of a device whose provider keeps links per device. A
 * remote pet links to one pet and a pet to one remote pet.
 */
export async function replaceDeviceLinks(
  db: Kysely<Database>,
  device: LinkedDevice,
  links: readonly DevicePetLinkDTO[],
): Promise<void> {
  if (device.scope !== 'device') {
    throw new PetLinkWriteRefused(
      409,
      `Device ${device.id} keeps its pet links on its account`,
    );
  }
  if (hasDuplicates(links.map((link) => link.external_pet_id))) {
    throw new PetLinkWriteRefused(400, 'A remote pet is linked twice');
  }
  const petIds = links.map((link) => link.pet_id);
  if (hasDuplicates(petIds)) {
    throw new PetLinkWriteRefused(400, 'A pet is linked twice');
  }
  if (petIds.length > 0) {
    const known = await db
      .selectFrom('pet')
      .select('id')
      .where('id', 'in', petIds)
      .execute();
    if (known.length !== petIds.length) {
      throw new PetLinkWriteRefused(
        400,
        'A link names a pet that does not exist',
      );
    }
  }

  await db.transaction().execute(async (trx) => {
    await trx
      .deleteFrom('device_pet_link')
      .where('device_id', '=', device.id)
      .execute();
    if (links.length === 0) return;
    await trx
      .insertInto('device_pet_link')
      .values(
        links.map((link) => ({
          device_id: device.id,
          external_pet_id: link.external_pet_id,
          pet_id: link.pet_id,
        })),
      )
      .execute();
  });
}
