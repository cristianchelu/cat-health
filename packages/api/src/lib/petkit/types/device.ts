import {
  keepValidItems,
  requireShape,
  validItem,
  type SkipItem,
} from '../../responseShape.ts';
import {
  CatalogDeviceCheck,
  CatalogGroupCheck,
  CloudDeviceCheck,
  CloudPetCheck,
  DeviceCatalogResponseCheck,
  DeviceRosterResponseCheck,
  FamilyCheck,
  FamilyListResponseCheck,
  RosterEntryCheck,
  type CatalogDeviceWire,
  type CloudDeviceWire,
  type CloudPetWire,
  type LegacyRosterDeviceWire,
  type RosterDeviceWire,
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

function modelFromWire(wire: CatalogDeviceWire): DeviceModelInfo {
  return {
    deviceTypeId: wire.deviceTypeId,
    typeId: wire.typeId ?? 0,
    category: wire.category ?? '',
    labelName: wire.labelName ?? '',
    labelUrl: wire.labelUrl ?? '',
    seqId: wire.seqId ?? 0,
    typeCode: wire.typeCode ?? 0,
  };
}

/** The name the owner gave a roster entry, else its family and id. */
function rosterDeviceName(
  deviceType: string,
  deviceId: number,
  name: string | null | undefined,
): string {
  if (name?.trim()) return name;
  return `${deviceType} ${deviceId}`;
}

/** A roster device, or null when its entry names no device family. */
function rosterDevice(
  fields: RosterDeviceWire | LegacyRosterDeviceWire['data'],
  family: string | null | undefined,
  modelType: number | null | undefined,
  groupId: number,
): PetKitCloudDevice | null {
  const deviceType = family?.toLowerCase();
  if (!deviceType) return null;

  return normalizeDevice({
    createdAt: fields.createdAt ?? 0,
    deviceId: fields.id,
    deviceName: rosterDeviceName(
      deviceType,
      fields.id,
      fields.name ?? fields.deviceName,
    ),
    deviceType,
    groupId,
    type: modelType ?? 0,
    typeCode: fields.typeCode ?? 0,
    uniqueId: fields.deviceTypeAndId ?? `${deviceType}-${fields.id}`,
  });
}

function deviceFromRosterEntry(
  entry: RosterDeviceWire | LegacyRosterDeviceWire,
  groupId: number,
): PetKitCloudDevice | null {
  if ('data' in entry) {
    const { data } = entry;
    return rosterDevice(
      data,
      entry.type || data.deviceType,
      data.deviceTypeId ?? data.type,
      groupId,
    );
  }
  return rosterDevice(entry, entry.type, entry.deviceTypeId, groupId);
}

/**
 * The devices of a roster reply, in either of its two layouts. A reply that is
 * not an object is a `ResponseShapeError`; an entry that fails its check, or
 * names no device family, is handed to `skip` and the rest are read.
 */
export function readDeviceRoster(
  value: unknown,
  request: string,
  groupId: number,
  skip: SkipItem,
): PetKitCloudDevice[] {
  const reply = requireShape(DeviceRosterResponseCheck, value, request);
  const devices: PetKitCloudDevice[] = [];
  for (const [index, entry] of (reply.devices ?? []).entries()) {
    const path = `/devices/${index}`;
    const checked = validItem(RosterEntryCheck, entry, path, skip);
    if (checked === undefined) continue;
    const device = deviceFromRosterEntry(checked, groupId);
    if (device) devices.push(device);
    else skip(`${path}/type`, 'names no device family');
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
    requireShape(DeviceCatalogResponseCheck, value, request),
    '',
    skip,
  );
  return groups.flatMap((group, index) =>
    keepValidItems(
      CatalogDeviceCheck,
      group.devices ?? [],
      `/${index}/devices`,
      skip,
    ).map(modelFromWire),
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
