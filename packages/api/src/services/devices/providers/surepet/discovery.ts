import { ProductId, resolveSurePetProductModelName } from 'shared';
import type { DeviceType } from 'shared';
import type { DiscoveredDevice } from '../../types.ts';
import type { SurePetCloudDevice } from './types.ts';

function mapSurePetProductToType(productId: number): DeviceType | undefined {
  switch (productId) {
    case ProductId.FEEDER_CONNECT:
      return 'feeder';
    case ProductId.POSEIDON_CONNECT:
      return 'water_fountain';
    default:
      return undefined;
  }
}

function defaultSurePetDeviceLabel(device: SurePetCloudDevice): string {
  if (device.name?.trim()) {
    return device.name.trim();
  }
  if (device.serial_number) {
    return `SurePet device (${device.serial_number})`;
  }
  return `SurePet device (${device.id})`;
}

export function mapSurePetCloudDeviceToDiscovery(
  device: SurePetCloudDevice,
  householdId: number | null | undefined,
): DiscoveredDevice {
  const household = device.household_id ?? householdId ?? undefined;
  const type = mapSurePetProductToType(device.product_id);
  const supported = device.product_id === ProductId.FEEDER_CONNECT;
  const modelName = resolveSurePetProductModelName(device.product_id);

  const config = {
    product_id: device.product_id,
    household_id: household,
    ...(device.serial_number ? { serial_number: device.serial_number } : {}),
  };

  if (!type) {
    return {
      externalId: String(device.id),
      name: defaultSurePetDeviceLabel(device),
      ...(modelName ? { modelName } : {}),
      config,
      supported: false,
    };
  }

  return {
    externalId: String(device.id),
    name: defaultSurePetDeviceLabel(device),
    ...(modelName ? { modelName } : {}),
    type,
    config,
    supported,
  };
}
