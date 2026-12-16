import {
  parseWithSchema,
  PetKitDeviceConfigSchema,
  requireWithSchema,
  type PetKitDeviceConfig,
} from 'shared';
import type { PetKitCloudDevice } from '../../../../lib/petkit/types/device.ts';
import type { Device } from '../../types.ts';

export function parsePetKitDeviceConfig(config: unknown): PetKitDeviceConfig {
  return requireWithSchema(
    PetKitDeviceConfigSchema,
    config,
    'PetKit device configuration',
  );
}

export function tryParsePetKitDeviceConfig(
  config: unknown,
): PetKitDeviceConfig | null {
  return parseWithSchema(PetKitDeviceConfigSchema, config) ?? null;
}

export function toPetKitCloudDevice(
  device: Device,
  config: PetKitDeviceConfig,
): PetKitCloudDevice {
  const deviceId = Number.parseInt(device.external_id, 10);
  if (!Number.isFinite(deviceId)) {
    throw new Error(`Invalid PetKit external_id for device ${device.id}`);
  }

  return {
    createdAt: 0,
    deviceId,
    deviceName: config.device_type,
    deviceType: config.device_type.toLowerCase(),
    groupId: config.group_id ?? 0,
    type: config.type ?? 0,
    typeCode: config.type_code ?? 0,
    uniqueId: `${config.device_type}-${deviceId}`,
  };
}
