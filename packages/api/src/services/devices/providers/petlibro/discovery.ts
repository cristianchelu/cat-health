import type { ProviderRemotePet } from 'shared';

import type { DiscoveredDevice } from '../../types.ts';
import { PETLIBRO_PRODUCT_TYPES } from './constants.ts';
import type {
  PetLibroCloudDevice,
  PetLibroCloudPet,
  PetLibroDeviceConfig,
} from './petlibroSchemas.ts';

/**
 * The account's devices this app can register, keyed by serial. A product
 * missing from `PETLIBRO_PRODUCT_TYPES` is left out rather than guessed at.
 */
export function discoverPetLibroDevices(
  devices: readonly PetLibroCloudDevice[],
): DiscoveredDevice[] {
  const discovered: DiscoveredDevice[] = [];
  for (const device of devices) {
    const type = PETLIBRO_PRODUCT_TYPES[device.productName];
    if (!type) continue;

    const config: PetLibroDeviceConfig = {
      product_name: device.productName,
      ...(device.productIdentifier
        ? { product_identifier: device.productIdentifier }
        : {}),
    };
    discovered.push({
      externalId: device.deviceSn,
      name: device.name?.trim() || `${device.productName} (${device.deviceSn})`,
      type,
      config,
    });
  }
  return discovered;
}

export function remotePetsFromCloud(
  pets: readonly PetLibroCloudPet[],
): ProviderRemotePet[] {
  return pets.map((pet) => ({
    external_id: String(pet.id),
    name: pet.name ?? null,
    ...(pet.rfid ? { metadata: { rfid: pet.rfid } } : {}),
  }));
}
