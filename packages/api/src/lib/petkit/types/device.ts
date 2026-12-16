import { isRecord } from 'shared';

import {
  keepValidItems,
  requireShape,
  type SkipItem,
} from '../../responseShape.ts';
import {
  CatalogDeviceCheck,
  CatalogGroupCheck,
  CatalogResponseCheck,
  CloudDeviceCheck,
  CloudPetCheck,
  DeviceRosterResponseCheck,
  FamilyCheck,
  FamilyListResponseCheck,
  type CloudDeviceWire,
  type CloudPetWire,
} from '../responseSchemas.ts';

export interface PetKitCloudDevice {
  createdAt: number;
  deviceId: number;
  deviceName: string;
  deviceType: string;
  groupId: number;
  type: number;
  typeCode: number;
  uniqueId: string;
}

export interface DeviceModelInfo {
  deviceTypeId: number;
  typeId: number;
  category: string;
  labelName: string;
  labelUrl: string;
  seqId: number;
  typeCode: number;
}

export interface Pet {
  avatar: string;
  createdAt: number;
  petId: number;
  petName: string;
}

export interface AccountData {
  deviceList: PetKitCloudDevice[];
  expired: boolean | null;
  groupId: number | null;
  name: string | null;
  owner: number | null;
  petList: Pet[];
}

/** The name the owner gave the device, as they wrote it; empty when unnamed. */
function normalizeDeviceName(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeLowerString(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.toLowerCase();
}

export function normalizeDevice(device: PetKitCloudDevice): PetKitCloudDevice {
  return {
    ...device,
    deviceName: normalizeDeviceName(device.deviceName),
    deviceType: normalizeLowerString(device.deviceType),
    typeCode: device.typeCode ?? 0,
    uniqueId: normalizeLowerString(device.uniqueId),
  };
}

function deviceFromWire(
  wire: CloudDeviceWire,
  familyGroupId: number | null,
): PetKitCloudDevice {
  return normalizeDevice({
    createdAt: wire.createdAt ?? 0,
    deviceId: wire.deviceId,
    deviceName: wire.deviceName ?? '',
    deviceType: wire.deviceType,
    groupId: wire.groupId ?? familyGroupId ?? 0,
    type: wire.type ?? 0,
    typeCode: wire.typeCode ?? 0,
    uniqueId: wire.uniqueId ?? `${wire.deviceType}-${wire.deviceId}`,
  });
}

function petFromWire(wire: CloudPetWire): Pet {
  return {
    avatar: wire.avatar ?? '',
    createdAt: wire.createdAt ?? 0,
    petId: wire.petId,
    petName: wire.petName,
  };
}

/**
 * The account's families with their devices and pets. A reply that is not a
 * list is a `ResponseShapeError`; a family, device or pet that fails its check
 * is handed to `skip` and the rest are read.
 */
export function readFamilyList(
  value: unknown,
  request: string,
  skip: SkipItem,
): AccountData[] {
  const families = keepValidItems(
    FamilyCheck,
    requireShape(FamilyListResponseCheck, value, request),
    '',
    skip,
  );
  return families.map((family, index) => {
    const groupId = family.groupId ?? null;
    return {
      deviceList: keepValidItems(
        CloudDeviceCheck,
        family.deviceList ?? [],
        `/${index}/deviceList`,
        skip,
      ).map((device) => deviceFromWire(device, groupId)),
      expired: family.expired ?? null,
      groupId,
      name: family.name ?? null,
      owner: family.owner ?? null,
      petList: keepValidItems(
        CloudPetCheck,
        family.petList ?? [],
        `/${index}/petList`,
        skip,
      ).map(petFromWire),
    };
  });
}

function mapDeviceModelInfo(raw: Record<string, unknown>): DeviceModelInfo {
  return {
    deviceTypeId: Number(raw.deviceTypeId),
    typeId: Number(raw.typeId),
    category: String(raw.category ?? ''),
    labelName: String(raw.labelName ?? ''),
    labelUrl: String(raw.labelUrl ?? ''),
    seqId: Number(raw.seqId ?? 0),
    typeCode: Number(raw.typeCode ?? 0),
  };
}

function rosterDeviceName(
  deviceType: string,
  deviceId: number,
  rawName: unknown,
): string {
  if (typeof rawName === 'string' && rawName.trim()) {
    return rawName;
  }
  return `${deviceType} ${deviceId}`;
}

function normalizeRosterDeviceEntry(
  entry: unknown,
  groupId: number,
): PetKitCloudDevice | null {
  if (!isRecord(entry)) {
    return null;
  }

  if (isRecord(entry.data)) {
    const data = entry.data;
    const deviceId = Number(data.id);
    if (!Number.isFinite(deviceId)) {
      return null;
    }

    const rosterType =
      typeof entry.type === 'string' ? entry.type.toLowerCase() : '';
    const deviceType =
      rosterType ||
      (typeof data.deviceType === 'string'
        ? data.deviceType.toLowerCase()
        : '');

    if (!deviceType) {
      return null;
    }

    return normalizeDevice({
      createdAt: Number(data.createdAt ?? 0),
      deviceId,
      deviceName: rosterDeviceName(
        deviceType,
        deviceId,
        data.name ?? data.deviceName,
      ),
      deviceType,
      groupId,
      type: Number(data.deviceTypeId ?? data.type ?? 0),
      typeCode: Number(data.typeCode ?? 0),
      uniqueId:
        typeof data.deviceTypeAndId === 'string'
          ? data.deviceTypeAndId
          : `${deviceType}-${deviceId}`,
    });
  }

  const deviceId = Number(entry.id ?? entry.deviceId);
  if (!Number.isFinite(deviceId)) {
    return null;
  }

  const deviceType = String(entry.type ?? entry.deviceType ?? '').toLowerCase();
  if (!deviceType) {
    return null;
  }

  return normalizeDevice({
    createdAt: Number(entry.createdAt ?? 0),
    deviceId,
    deviceName: rosterDeviceName(
      deviceType,
      deviceId,
      entry.name ?? entry.deviceName,
    ),
    deviceType,
    groupId,
    type: Number(entry.deviceTypeId ?? entry.typeId ?? 0),
    typeCode: Number(entry.typeCode ?? 0),
    uniqueId:
      typeof entry.deviceTypeAndId === 'string'
        ? entry.deviceTypeAndId
        : String(entry.uniqueId ?? deviceId),
  });
}

/**
 * The devices of a roster reply, in either of its two layouts. A reply that is
 * not an object is a `ResponseShapeError`; an entry without an id or a type is
 * left out.
 */
export function readDeviceRoster(
  value: unknown,
  request: string,
  groupId: number,
): PetKitCloudDevice[] {
  const reply = requireShape(DeviceRosterResponseCheck, value, request);
  const devices: PetKitCloudDevice[] = [];
  for (const entry of reply.devices ?? []) {
    const device = normalizeRosterDeviceEntry(entry, groupId);
    if (device) devices.push(device);
  }
  return devices;
}

/** The device catalog, flattened across its groups. */
export function readDeviceCatalog(
  value: unknown,
  request: string,
  skip: SkipItem,
): DeviceModelInfo[] {
  const groups = keepValidItems(
    CatalogGroupCheck,
    requireShape(CatalogResponseCheck, value, request),
    '',
    skip,
  );
  return groups.flatMap((group, index) =>
    keepValidItems(
      CatalogDeviceCheck,
      group.devices ?? [],
      `/${index}/devices`,
      skip,
    ).map(mapDeviceModelInfo),
  );
}

export function mergePetKitDeviceLists(
  primary: PetKitCloudDevice[],
  secondary: PetKitCloudDevice[],
): PetKitCloudDevice[] {
  const seen = new Set(primary.map((device) => device.deviceId));
  const merged = [...primary];
  for (const device of secondary) {
    if (seen.has(device.deviceId)) {
      continue;
    }
    seen.add(device.deviceId);
    merged.push(device);
  }
  return merged;
}
