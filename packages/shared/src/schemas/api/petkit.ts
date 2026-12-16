import { type Static, Type } from '@fastify/type-provider-typebox';
import { ProviderPetLinkSchema } from './integrations.ts';

export const PetKitSyncConfigSchema = Type.Object({
  // Per-device high-water cursors: epoch seconds of the newest ingested record,
  // keyed by device external id. Bounds each refresh's record ingest to a
  // recent window instead of re-mapping the full history every poll.
  litter_cursors: Type.Optional(Type.Record(Type.String(), Type.Number())),
  feed_cursors: Type.Optional(Type.Record(Type.String(), Type.Number())),
});
export type PetKitSyncConfig = Static<typeof PetKitSyncConfigSchema>;

/**
 * User-supplied account settings. Stored in `provider_account.config`, editable
 * from the UI, and validated at the API boundary. Must never hold credentials
 * the provider obtained at runtime — those live in {@link PetKitRuntimeStateSchema}.
 */
export const PetKitAccountConfigSchema = Type.Object({
  username: Type.String(),
  password: Type.String(),
  pet_links: Type.Optional(Type.Array(ProviderPetLinkSchema)),
});
export type PetKitAccountConfig = Static<typeof PetKitAccountConfigSchema>;

/**
 * Provider-managed runtime state. Stored in `provider_account.runtime_state`,
 * written only by PetKitSessionStore, and never sent to the client.
 */
export const PetKitRuntimeStateSchema = Type.Object({
  region: Type.Optional(Type.String()),
  timezone: Type.Optional(Type.String()),
  api_base_url: Type.Optional(Type.String()),
  session_id: Type.Optional(Type.String()),
  session_user_id: Type.Optional(Type.String()),
  session_expires_in: Type.Optional(Type.Number()),
  session_created_at: Type.Optional(Type.String()),
  sync: Type.Optional(PetKitSyncConfigSchema),
});
export type PetKitRuntimeState = Static<typeof PetKitRuntimeStateSchema>;

export const PetKitDeviceConfigSchema = Type.Object({
  device_type: Type.String(),
  /** The product name PetKit's catalog gives the device, written at discovery. */
  model_name: Type.Optional(Type.String()),
  type: Type.Optional(Type.Number()),
  type_code: Type.Optional(Type.Number()),
  group_id: Type.Optional(Type.Number()),
});
export type PetKitDeviceConfig = Static<typeof PetKitDeviceConfigSchema>;

export const PetKitDeviceStateSchema = Type.Object({
  provider: Type.Literal('petkit'),
  hasCamera: Type.Boolean(),
  deviceType: Type.Optional(Type.String()),
  petInTime: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  eating: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  feeding: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  lastRefreshedAt: Type.Optional(Type.String()),
});
export type PetKitDeviceState = Static<typeof PetKitDeviceStateSchema>;
