import { format } from 'date-fns';

import { PETKIT_API_PATHS } from '../const/endpoints.ts';
import {
  FEEDER_WITH_CAMERA,
  LITTER_WITH_CAMERA,
  PetKitDeviceType,
} from '../const/devices.ts';
import type { PetKitCloudDevice } from '../types/device.ts';

export interface DeviceApiRequest {
  method: 'GET' | 'POST';
  path: string;
  params?: Record<string, string | number>;
}

function deviceScopedPath(device: PetKitCloudDevice, segment: string): string {
  return `${device.deviceType}/${segment}`;
}

export function formatRecordDay(date = new Date()): string {
  return format(date, 'yyyyMMdd');
}

export function buildDeviceDetailRequest(
  device: PetKitCloudDevice,
): DeviceApiRequest {
  return {
    method: 'POST',
    path: deviceScopedPath(device, PETKIT_API_PATHS.deviceDetail),
    params: { id: device.deviceId },
  };
}

/**
 * The hoppers a refill covers, as `noRemind` names them: 1 and 2 for one
 * hopper of a dual-hopper feeder, 3 for both or for a single hopper.
 */
export type RefilledHoppers = 1 | 2 | 3;

/** Tells a feeder its food was topped up, clearing the empty it noted. */
export function buildFoodAddedRequest(
  device: PetKitCloudDevice,
  hoppers: RefilledHoppers,
): DeviceApiRequest {
  return {
    method: 'POST',
    path: deviceScopedPath(device, PETKIT_API_PATHS.foodAdded),
    params: { deviceId: device.deviceId, noRemind: hoppers },
  };
}

/**
 * The route a feeder lists its day on. D4 and D4s list it as the app's home
 * screen loads it, since feedStatistic carries only totals; Feeder and Feeder
 * Mini have no getDeviceRecord route and spell the day list in lowercase.
 */
function feederRecordsSegment(deviceType: string): string {
  switch (deviceType) {
    case PetKitDeviceType.D4:
    case PetKitDeviceType.D4S:
      return PETKIT_API_PATHS.dailyFeed;
    case PetKitDeviceType.FEEDER:
    case PetKitDeviceType.FEEDER_MINI:
      return PETKIT_API_PATHS.dailyFeed.toLowerCase();
    case PetKitDeviceType.D3:
      return PETKIT_API_PATHS.dailyFeedAndEat;
    default:
      return PETKIT_API_PATHS.deviceRecords;
  }
}

export function buildFeederRecordsRequest(
  device: PetKitCloudDevice,
  day = formatRecordDay(),
): DeviceApiRequest {
  return {
    method: 'POST',
    path: deviceScopedPath(
      device,
      feederRecordsSegment(device.deviceType.toLowerCase()),
    ),
    params: {
      days: day,
      deviceId: device.deviceId,
    },
  };
}

export function buildLitterRecordsRequest(
  device: PetKitCloudDevice,
): DeviceApiRequest {
  const deviceType = device.deviceType.toLowerCase();
  const segment =
    deviceType === PetKitDeviceType.T5 || deviceType === PetKitDeviceType.T6
      ? PETKIT_API_PATHS.deviceRecordsRelease
      : PETKIT_API_PATHS.deviceRecords;

  if (LITTER_WITH_CAMERA.some((type) => type === deviceType)) {
    return {
      method: 'POST',
      path: deviceScopedPath(device, segment),
      params: {
        timestamp: Math.floor(Date.now() / 1000),
        deviceId: device.deviceId,
        type: device.typeCode,
      },
    };
  }

  throw new Error(
    `Litter records are not supported for device type: ${deviceType}`,
  );
}

export function buildPetOutGraphRequest(
  device: PetKitCloudDevice,
): DeviceApiRequest {
  const deviceType = device.deviceType.toLowerCase();
  if (!LITTER_WITH_CAMERA.some((type) => type === deviceType)) {
    throw new Error(`Pet out graph is only available on camera litter models`);
  }

  return {
    method: 'POST',
    path: deviceScopedPath(device, PETKIT_API_PATHS.petOutGraph),
    params: {
      timestamp: Math.floor(Date.now() / 1000),
      deviceId: device.deviceId,
    },
  };
}

export function isCameraFeeder(deviceType: string): boolean {
  return FEEDER_WITH_CAMERA.some((type) => type === deviceType.toLowerCase());
}

export function isCameraLitter(deviceType: string): boolean {
  return LITTER_WITH_CAMERA.some((type) => type === deviceType.toLowerCase());
}
