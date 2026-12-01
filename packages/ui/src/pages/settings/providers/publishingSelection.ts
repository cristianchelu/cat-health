import {
  PET_FACT_GROUPS,
  type DeviceType,
  type GetAccountPublishingResponseDTO,
  type PetFactGroup,
  type PublishingSelection,
} from 'shared';
import { isRecord } from '@/lib/utils';

/**
 * A selection as the form holds it: both lists present and in one order, so
 * two drafts that hold back the same things compare equal and a switch flipped
 * back leaves the form clean.
 */
export type PublishingDraft = Required<PublishingSelection>;

export interface PublishingGroupRow {
  group: PetFactGroup;
  available: boolean;
  published: boolean;
}

export interface PublishingPetRow {
  petId: number;
  name: string;
  avatarUrl?: string;
  groups: PublishingGroupRow[];
}

export interface PublishingDeviceRow {
  deviceId: number;
  name: string;
  type: DeviceType;
  published: boolean;
}

export interface PublishingRows {
  pets: PublishingPetRow[];
  devices: PublishingDeviceRow[];
}

function isPetFactGroup(value: unknown): value is PetFactGroup {
  return PET_FACT_GROUPS.some((group) => group === value);
}

function isId(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

function ordered(draft: PublishingDraft): PublishingDraft {
  const heldByPet = new Map<number, Set<PetFactGroup>>();
  for (const entry of draft.excluded_pet_groups) {
    const held = heldByPet.get(entry.pet_id) ?? new Set<PetFactGroup>();
    for (const group of entry.groups) held.add(group);
    heldByPet.set(entry.pet_id, held);
  }
  return {
    excluded_pet_groups: [...heldByPet]
      .filter(([, held]) => held.size > 0)
      .sort(([a], [b]) => a - b)
      .map(([pet_id, held]) => ({
        pet_id,
        groups: PET_FACT_GROUPS.filter((group) => held.has(group)),
      })),
    excluded_device_ids: [...new Set(draft.excluded_device_ids)].sort(
      (a, b) => a - b,
    ),
  };
}

function petGroupEntry(entry: unknown): PublishingDraft['excluded_pet_groups'] {
  if (!isRecord(entry) || !isId(entry.pet_id) || !Array.isArray(entry.groups)) {
    return [];
  }
  return [
    { pet_id: entry.pet_id, groups: entry.groups.filter(isPetFactGroup) },
  ];
}

/** Never throws: whatever an account has stored still has to open in the form. */
export function readPublishingDraft(value: unknown): PublishingDraft {
  if (!isRecord(value)) {
    return { excluded_pet_groups: [], excluded_device_ids: [] };
  }
  const pets: unknown[] = Array.isArray(value.excluded_pet_groups)
    ? value.excluded_pet_groups
    : [];
  const devices: unknown[] = Array.isArray(value.excluded_device_ids)
    ? value.excluded_device_ids
    : [];
  return ordered({
    excluded_pet_groups: pets.flatMap(petGroupEntry),
    excluded_device_ids: devices.filter(isId),
  });
}

/**
 * What an account's config keeps of a draft: the lists that hold something
 * back, and nothing at all when none does.
 */
export function publishingSelectionOf(
  draft: PublishingDraft,
): PublishingSelection | undefined {
  const selection: PublishingSelection = {};
  if (draft.excluded_pet_groups.length > 0) {
    selection.excluded_pet_groups = draft.excluded_pet_groups;
  }
  if (draft.excluded_device_ids.length > 0) {
    selection.excluded_device_ids = draft.excluded_device_ids;
  }
  return Object.keys(selection).length > 0 ? selection : undefined;
}

/**
 * The catalog with the draft applied, groups in `PET_FACT_GROUPS` order. A
 * group nothing can feed reads as not published whatever the draft says.
 */
export function publishingRows(
  catalog: GetAccountPublishingResponseDTO,
  draft: PublishingDraft,
): PublishingRows {
  const heldDevices = new Set(draft.excluded_device_ids);
  return {
    pets: catalog.pets.map((pet) => {
      const held = new Set(
        draft.excluded_pet_groups.find((entry) => entry.pet_id === pet.pet_id)
          ?.groups,
      );
      return {
        petId: pet.pet_id,
        name: pet.name,
        avatarUrl: pet.avatar_url,
        groups: PET_FACT_GROUPS.flatMap((group) => {
          const offered = pet.groups.find((entry) => entry.group === group);
          if (!offered) return [];
          return [
            {
              group,
              available: offered.available,
              published: offered.available && !held.has(group),
            },
          ];
        }),
      };
    }),
    devices: catalog.devices.map((device) => ({
      deviceId: device.device_id,
      name: device.name,
      type: device.type,
      published: !heldDevices.has(device.device_id),
    })),
  };
}

/**
 * Publishes or holds back one of a pet's groups. A group the catalog does not
 * offer as available leaves the draft as it was: there is no switch to have
 * flipped, and holding back nothing must not be stored.
 */
export function setPetGroupPublished(
  catalog: GetAccountPublishingResponseDTO,
  draft: PublishingDraft,
  petId: number,
  group: PetFactGroup,
  published: boolean,
): PublishingDraft {
  const offered = catalog.pets
    .find((pet) => pet.pet_id === petId)
    ?.groups.find((entry) => entry.group === group);
  if (!offered?.available) return draft;

  const held = new Set(
    draft.excluded_pet_groups.find((entry) => entry.pet_id === petId)?.groups,
  );
  if (published) held.delete(group);
  else held.add(group);
  return ordered({
    ...draft,
    excluded_pet_groups: [
      ...draft.excluded_pet_groups.filter((entry) => entry.pet_id !== petId),
      { pet_id: petId, groups: [...held] },
    ],
  });
}

export function setDevicePublished(
  draft: PublishingDraft,
  deviceId: number,
  published: boolean,
): PublishingDraft {
  const others = draft.excluded_device_ids.filter((id) => id !== deviceId);
  return ordered({
    ...draft,
    excluded_device_ids: published ? others : [...others, deviceId],
  });
}
