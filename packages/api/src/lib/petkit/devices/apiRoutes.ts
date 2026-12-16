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

export function buildFeederRecordsRequest(
  device: PetKitCloudDevice,
  day = formatRecordDay(),
): DeviceApiRequest {
  const deviceType = device.deviceType.toLowerCase();

  // D4 and D4s list their day as the app's home screen loads it; feedStatistic
  // carries only totals.
  if (
    deviceType === PetKitDeviceType.D4 ||
    deviceType === PetKitDeviceType.D4S
  ) {
    return {
      method: 'POST',
      path: deviceScopedPath(device, PETKIT_API_PATHS.dailyFeed),
      params: {
        days: day,
        deviceId: device.deviceId,
      },
    };
  }

  // Feeder and Feeder Mini have no getDeviceRecord route, and spell the day
  // list in lowercase.
  if (
    deviceType === PetKitDeviceType.FEEDER ||
    deviceType === PetKitDeviceType.FEEDER_MINI
  ) {
    return {
      method: 'POST',
      path: deviceScopedPath(device, PETKIT_API_PATHS.dailyFeed.toLowerCase()),
      params: {
        days: day,
        deviceId: device.deviceId,
      },
    };
  }

  if (deviceType === PetKitDeviceType.D3) {
    return {
      method: 'POST',
      path: deviceScopedPath(device, PETKIT_API_PATHS.dailyFeedAndEat),
      params: {
        days: day,
        deviceId: device.deviceId,
      },
    };
  }

  return {
    method: 'POST',
    path: deviceScopedPath(device, PETKIT_API_PATHS.deviceRecords),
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
