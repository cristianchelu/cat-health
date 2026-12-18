import { type Static, Type } from '@fastify/type-provider-typebox';
import { DeviceTypeSchema } from '../../constants/devices.ts';
import { PetLinkScopeSchema } from './petRoster.ts';

/**
 * Where a provider belongs in any list of providers, in the order those lists
 * show it. Declared by the provider, never derived from its capabilities: a
 * provider can gain a second capability and still belong in one place.
 * `service` is what other integrations work through, such as a broker or a
 * model endpoint.
 */
export const PROVIDER_CATEGORIES = [
  'devices',
  'smart_home',
  'service',
] as const;
export type ProviderCategory = (typeof PROVIDER_CATEGORIES)[number];

export const ProviderCategorySchema = Type.Unsafe<ProviderCategory>(
  Type.Union(PROVIDER_CATEGORIES.map((category) => Type.Literal(category))),
);

export const ProviderCapabilitiesSchema = Type.Object({
  supports_discovery: Type.Optional(Type.Boolean()),
  supports_pet_linking: Type.Optional(Type.Boolean()),
  /**
   * Where the provider's pet links live. A provider that keeps pets per device
   * says `device`; absent means its links, if any, live on the account.
   */
  pet_link_scope: Type.Optional(PetLinkScopeSchema),
  skip_discovery: Type.Optional(Type.Boolean()),
  allows_direct_registration: Type.Optional(Type.Boolean()),
  supported_device_types: Type.Optional(Type.Array(DeviceTypeSchema)),
  /**
   * The provider can answer a vision prompt, so its accounts may be attached to
   * a device's recognition. Separate from `supported_device_types`: a provider
   * can offer this without registering any device of its own.
   */
  supports_recognition: Type.Optional(Type.Boolean()),
  /**
   * The provider's accounts are broker connections other accounts may publish
   * over. An account that needs a broker offers the ones whose provider says
   * this, whatever that provider is called.
   */
  offers_mqtt_transport: Type.Optional(Type.Boolean()),
  /**
   * The provider's accounts send the household somewhere else. They carry a
   * `PublishingSelection` in their config and answer the account's
   * `publishing` action.
   */
  supports_publishing: Type.Optional(Type.Boolean()),
});
export type ProviderCapabilities = Static<typeof ProviderCapabilitiesSchema>;

export const ProviderRemotePetSchema = Type.Object({
  external_id: Type.String(),
  name: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  metadata: Type.Optional(Type.Unknown()),
});
export type ProviderRemotePet = Static<typeof ProviderRemotePetSchema>;

export const ProviderPetLinkSchema = Type.Object({
  external_pet_id: Type.String(),
  pet_id: Type.Number(),
  remote_name: Type.Optional(Type.String()),
  metadata: Type.Optional(Type.Unknown()),
});
export type ProviderPetLink = Static<typeof ProviderPetLinkSchema>;

export const GetProviderRemotePetsResponseSchema = Type.Array(
  ProviderRemotePetSchema,
);
export type GetProviderRemotePetsResponseDTO = Static<
  typeof GetProviderRemotePetsResponseSchema
>;
