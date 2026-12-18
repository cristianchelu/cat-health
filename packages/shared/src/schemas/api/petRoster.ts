import { type Static, Type } from '@fastify/type-provider-typebox';

import { WriteFailureReasonSchema } from './deviceControls.ts';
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
  /** The smallest step the device stores, in grams. */
  resolution_g: Type.Number({ exclusiveMinimum: 0 }),
  min_g: Type.Number({ minimum: 0 }),
  max_g: Type.Number({ minimum: 0 }),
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
 * `out_of_range`: the value is outside what the device can hold.
 * `no_reading`: the record has no value for the pet yet.
 * `not_on_device`: the link names a remote pet the device does not have.
 */
export const ROSTER_HOLD_REASONS = [
  'out_of_range',
  'no_reading',
  'not_on_device',
] as const;
export type RosterHoldReason = (typeof ROSTER_HOLD_REASONS)[number];

export const DeviceRosterEntrySchema = Type.Object({
  external_pet_id: Type.String(),
  pet_id: Type.Number(),
  /** What the device should hold; null when it should hold nothing. */
  desired: Type.Union([Type.Number(), Type.Null()]),
  /**
   * What the device holds; null when it holds nothing. Absent when the device
   * cannot report it, and every reconcile then writes the desired value.
   */
  observed: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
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
  pet_id: Type.Union([Type.Number(), Type.Null()]),
});
export type DeviceRemotePet = Static<typeof DeviceRemotePetSchema>;

/** A device's roster as it stands: nothing is written to read it. */
export const GetDeviceRosterResponseSchema = Type.Object({
  link_scope: PetLinkScopeSchema,
  /** A write now would change how the device judges what it is doing. */
  busy: Type.Boolean(),
  remote_pets: Type.Array(DeviceRemotePetSchema),
  facets: Type.Array(DeviceRosterFacetSchema),
});
export type GetDeviceRosterResponseDTO = Static<
  typeof GetDeviceRosterResponseSchema
>;

export const RosterWriteSchema = Type.Object({
  facet: literalUnion<PetFacetKey>(PET_FACETS),
  external_pet_id: Type.String(),
  op: Type.Union([Type.Literal('set'), Type.Literal('clear')]),
  status: Type.Union([Type.Literal('applied'), Type.Literal('failed')]),
  reason: Type.Optional(WriteFailureReasonSchema),
  message: Type.Optional(Type.String()),
});
export type RosterWrite = Static<typeof RosterWriteSchema>;

/**
 * A reconcile's outcome. `deferred` wrote nothing because the device was busy.
 * `done` lists every write it made; a failed write does not hold back the
 * others, since each is a value of its own.
 */
export const ReconcileDeviceRosterResponseSchema = Type.Union([
  Type.Object({
    status: Type.Literal('deferred'),
    reason: Type.Literal('busy'),
  }),
  Type.Object({
    status: Type.Literal('done'),
    writes: Type.Array(RosterWriteSchema),
  }),
]);
export type ReconcileDeviceRosterResponseDTO = Static<
  typeof ReconcileDeviceRosterResponseSchema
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
