import { type Static, Type } from '@fastify/type-provider-typebox';

import { literalUnion } from '../runtimeSchema.ts';

/**
 * A device's pet roster: the facts about our pets that a device keeps its own
 * copy of, kept in step with the household record. A device tells pets apart
 * by its own ids (remote pets); a link maps one to one of ours, and is the only
 * part of the roster that is stored.
 */

/**
 * Where a provider's links live: on the account, when its pets belong to a
 * cloud account every device shares, or on each device, when a device keeps
 * pets of its own.
 */
export const PET_LINK_SCOPES = ['account', 'device'] as const;
export type PetLinkScope = (typeof PET_LINK_SCOPES)[number];
export const PetLinkScopeSchema = literalUnion<PetLinkScope>(PET_LINK_SCOPES);

/** The facts a device can hold about a pet. */
export const PET_FACETS = ['weight'] as const;
export type PetFacetKey = (typeof PET_FACETS)[number];

/** How a device holds a pet's weight, as it declares it. */
export const WeightFacetDescriptorSchema = Type.Object({
  facet: Type.Literal('weight'),
  /**
   * The relative difference within which the device takes a reading for a
   * pet's. Two pets closer than this are ones it cannot tell apart.
   */
  match_tolerance: Type.Number({ minimum: 0 }),
});
export type WeightFacetDescriptor = Static<typeof WeightFacetDescriptorSchema>;

export const FacetDescriptorSchema = Type.Union([WeightFacetDescriptorSchema]);
export type FacetDescriptor = Static<typeof FacetDescriptorSchema>;

/**
 * What the reconcile does with one linked remote pet. `hold` writes nothing
 * and says why.
 */
export const ROSTER_OPS = ['in_sync', 'set', 'clear', 'hold'] as const;
export type RosterOp = (typeof ROSTER_OPS)[number];

/**
 * `no_reading`: the record has no value for the pet yet.
 * `not_on_device`: the link names a remote pet the device does not have.
 */
export const ROSTER_HOLD_REASONS = ['no_reading', 'not_on_device'] as const;
export type RosterHoldReason = (typeof ROSTER_HOLD_REASONS)[number];

export const DeviceRosterEntrySchema = Type.Object({
  external_pet_id: Type.String(),
  pet_id: Type.Number(),
  /** What the device should hold; null when it should hold nothing. */
  desired: Type.Union([Type.Number(), Type.Null()]),
  /** What the device holds; null when it holds nothing. */
  observed: Type.Union([Type.Number(), Type.Null()]),
  op: literalUnion<RosterOp>(ROSTER_OPS),
  hold_reason: Type.Optional(
    literalUnion<RosterHoldReason>(ROSTER_HOLD_REASONS),
  ),
  /**
   * Other pets on this device whose values are close enough that the device
   * may mistake one for the other. A warning: the value is still written.
   */
  close_to: Type.Optional(Type.Array(Type.Number())),
});
export type DeviceRosterEntry = Static<typeof DeviceRosterEntrySchema>;

export const DeviceRosterFacetSchema = Type.Object({
  descriptor: FacetDescriptorSchema,
  entries: Type.Array(DeviceRosterEntrySchema),
});
export type DeviceRosterFacet = Static<typeof DeviceRosterFacetSchema>;

export const DeviceRemotePetSchema = Type.Object({
  external_id: Type.String(),
  /** The device's own name for the pet. */
  name: Type.String(),
  pet_id: Type.Union([Type.Number(), Type.Null()]),
});
export type DeviceRemotePet = Static<typeof DeviceRemotePetSchema>;

/** A device's roster as it stands: nothing is written to read it. */
export const GetDeviceRosterResponseSchema = Type.Object({
  link_scope: PetLinkScopeSchema,
  remote_pets: Type.Array(DeviceRemotePetSchema),
  facets: Type.Array(DeviceRosterFacetSchema),
});
export type GetDeviceRosterResponseDTO = Static<
  typeof GetDeviceRosterResponseSchema
>;

export const DevicePetLinkSchema = Type.Object({
  external_pet_id: Type.String({ minLength: 1 }),
  pet_id: Type.Integer(),
});
export type DevicePetLinkDTO = Static<typeof DevicePetLinkSchema>;

/** Replaces every link of a device whose provider keeps links per device. */
export const PutDevicePetLinksBodySchema = Type.Array(DevicePetLinkSchema);
export const PutDevicePetLinksResponseSchema = Type.Array(DevicePetLinkSchema);
export type PutDevicePetLinksBodyDTO = Static<
  typeof PutDevicePetLinksBodySchema
>;
