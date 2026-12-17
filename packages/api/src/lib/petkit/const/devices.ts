// Ported from pypetkitapi/const.py (device model literals)

export const PetKitDeviceType = {
  T3: 't3',
  T4: 't4',
  T5: 't5',
  T6: 't6',
  T7: 't7',
  D4H: 'd4h',
  D4SH: 'd4sh',
  D4: 'd4',
  D4S: 'd4s',
  D3: 'd3',
  FEEDER: 'feeder',
  FEEDER_MINI: 'feedermini',
} as const;

export const LITTER_WITH_CAMERA = [
  PetKitDeviceType.T5,
  PetKitDeviceType.T6,
  PetKitDeviceType.T7,
] as const;

export const LITTER_NO_CAMERA = [
  PetKitDeviceType.T3,
  PetKitDeviceType.T4,
] as const;

export const LITTER_TYPES = [
  PetKitDeviceType.T3,
  PetKitDeviceType.T4,
  PetKitDeviceType.T5,
  PetKitDeviceType.T6,
  PetKitDeviceType.T7,
] as const;

export const FEEDER_WITH_CAMERA = [
  PetKitDeviceType.D4H,
  PetKitDeviceType.D4SH,
] as const;

export const V1_LITTER_TYPES = [...LITTER_WITH_CAMERA] as const;
export const V1_FEEDER_TYPES = [...FEEDER_WITH_CAMERA] as const;

export const FEEDER_TYPES = [
  PetKitDeviceType.D3,
  PetKitDeviceType.D4,
  PetKitDeviceType.D4S,
  PetKitDeviceType.D4H,
  PetKitDeviceType.D4SH,
  PetKitDeviceType.FEEDER,
  PetKitDeviceType.FEEDER_MINI,
] as const;

export function isPetKitFeederType(deviceType: string): boolean {
  const normalized = deviceType.toLowerCase();
  return (
    FEEDER_TYPES.some((type) => type === normalized) ||
    normalized.startsWith('d4') ||
    normalized.startsWith('feeder')
  );
}

export function isV1PetKitDeviceType(deviceType: string): boolean {
  const normalized = deviceType.toLowerCase();
  return (
    V1_LITTER_TYPES.some((type) => type === normalized) ||
    V1_FEEDER_TYPES.some((type) => type === normalized)
  );
}

/** A device's `pim`: offline, or how it is powered (PetKit app 13.9.2). */
export const PetKitPowerMode = {
  OFFLINE: 0,
  MAINS: 1,
  BATTERY: 2,
} as const;
