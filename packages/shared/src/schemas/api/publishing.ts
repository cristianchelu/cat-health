import { type Static, Type } from '@fastify/type-provider-typebox';
import { DeviceTypeSchema } from '../../constants/devices.ts';

/**
 * What a pet's published facts are grouped by. A group is held back or sent as
 * a whole; single values inside one are the receiving side's to hide.
 */
export const PET_FACT_GROUPS = [
  'presence',
  'weight',
  'litterbox',
  'water',
  'food',
  'photo',
] as const;
export type PetFactGroup = (typeof PET_FACT_GROUPS)[number];

export const PetFactGroupSchema = Type.Unsafe<PetFactGroup>(
  Type.Union(PET_FACT_GROUPS.map((group) => Type.Literal(group))),
);

/**
 * What an account that publishes the household elsewhere holds back, kept in
 * that account's config. It lists exclusions, so a pet or device added later
 * is published without anyone revisiting the form.
 */
export const PublishingSelectionSchema = Type.Object({
  excluded_pet_groups: Type.Optional(
    Type.Array(
      Type.Object({
        pet_id: Type.Number(),
        groups: Type.Array(PetFactGroupSchema),
      }),
    ),
  ),
  excluded_device_ids: Type.Optional(Type.Array(Type.Number())),
});
export type PublishingSelection = Static<typeof PublishingSelectionSchema>;

export const PublishablePetGroupSchema = Type.Object({
  group: PetFactGroupSchema,
  /** False while nothing in the household can feed this group for this pet. */
  available: Type.Boolean(),
  /** The devices that feed it, when it comes from devices. */
  source_device_ids: Type.Array(Type.Number()),
});
export type PublishablePetGroup = Static<typeof PublishablePetGroupSchema>;

export const PublishablePetSchema = Type.Object({
  pet_id: Type.Number(),
  name: Type.String(),
  avatar_url: Type.Optional(Type.String()),
  groups: Type.Array(PublishablePetGroupSchema),
});
export type PublishablePet = Static<typeof PublishablePetSchema>;

export const PublishableDeviceSchema = Type.Object({
  device_id: Type.Number(),
  name: Type.String(),
  type: DeviceTypeSchema,
});
export type PublishableDevice = Static<typeof PublishableDeviceSchema>;

/** Everything an account could publish, before its selection is applied. */
export const GetAccountPublishingResponseSchema = Type.Object({
  pets: Type.Array(PublishablePetSchema),
  devices: Type.Array(PublishableDeviceSchema),
});
export type GetAccountPublishingResponseDTO = Static<
  typeof GetAccountPublishingResponseSchema
>;
