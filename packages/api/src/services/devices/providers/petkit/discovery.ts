import type { DeviceType } from 'shared';
import type { DeviceModelInfo } from '../../../../lib/petkit/types/device.ts';
import {
  isPetKitFeederType,
  LITTER_TYPES,
} from '../../../../lib/petkit/const/devices.ts';
import { isWaterFountainType } from '../../../../lib/petkit/const/fountain.ts';
import {
  isCameraFeeder,
  isCameraLitter,
} from '../../../../lib/petkit/devices/apiRoutes.ts';
import type { PetKitCloudDevice } from '../../../../lib/petkit/types/device.ts';
import type { DiscoveredDevice } from '../../types.ts';

function mapPetKitDeviceCategory(deviceType: string): DeviceType | null {
  const normalized = deviceType.toLowerCase();
  if (LITTER_TYPES.some((type) => type === normalized)) {
    return 'litterbox';
  }
  if (isPetKitFeederType(normalized)) {
    return 'feeder';
  }
  if (isWaterFountainType(normalized)) {
    return 'water_fountain';
  }
  return null;
}

function isPetKitDiscoverySupported(
  deviceType: string,
  type: DeviceType,
): boolean {
  const normalized = deviceType.toLowerCase();
  if (type === 'litterbox') {
    return isCameraLitter(normalized);
  }
  if (type === 'feeder') {
    return isCameraFeeder(normalized);
  }
  return false;
}

function formatPetKitCatalogLabel(labelName: string): string {
  const trimmed = labelName.trim();
  if (!trimmed) {
    return trimmed;
  }
  if (trimmed === trimmed.toLowerCase()) {
    return trimmed.replace(/\b\w/g, (character) => character.toUpperCase());
  }
  return trimmed;
}

export function resolvePetKitModelName(
  device: PetKitCloudDevice,
  catalog: readonly DeviceModelInfo[],
): string | undefined {
  const match = catalog.find(
    (entry) =>
      entry.deviceTypeId === device.type && entry.typeCode === device.typeCode,
  );
  if (!match?.labelName.trim()) {
    return undefined;
  }
  return formatPetKitCatalogLabel(match.labelName);
}

export function mapPetKitCloudDeviceToDiscovery(
  device: PetKitCloudDevice,
  catalog: readonly DeviceModelInfo[] = [],
): DiscoveredDevice {
  const modelName = resolvePetKitModelName(device, catalog);
  const config = {
    device_type: device.deviceType,
    ...(modelName ? { model_name: modelName } : {}),
    type: device.type,
    type_code: device.typeCode,
    group_id: device.groupId,
  };
  const name =
    device.deviceName || modelName || device.deviceType.toUpperCase();

  const type = mapPetKitDeviceCategory(device.deviceType);
  if (!type) {
    return {
      externalId: String(device.deviceId),
      name,
      ...(modelName ? { modelName } : {}),
      config,
      supported: false,
    };
  }

  return {
    externalId: String(device.deviceId),
    name,
    ...(modelName ? { modelName } : {}),
    type,
    config,
    supported: isPetKitDiscoverySupported(device.deviceType, type),
  };
}
