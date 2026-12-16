import { type Static, Type } from '@fastify/type-provider-typebox';
import { ProviderPetLinkSchema } from './integrations.ts';

/** SurePet device `product_id` values; their app's `DeviceType`. */
export const ProductId = {
  PET: 0,
  HUB: 1,
  PET_DOOR: 3,
  FEEDER_CONNECT: 4,
  DUAL_SCAN_CONNECT: 6,
  POSEIDON_CONNECT: 8,
  DUAL_SCAN_PET_DOOR: 10,
  NO_ID_DOG_BOWL_CONNECT: 32,
} as const;

export type ProductIdValue = (typeof ProductId)[keyof typeof ProductId];

/** The feeder's bowl layout; their app's `DeviceFeederBowlType` (`Single`, `Half`). */
export const SurePetBowlType = {
  LARGE: 1,
  TWO_SMALL: 4,
} as const;

/** What a feeder bowl is set to hold; their app's `FeederFoodType`. */
export const SurePetFoodType = {
  WET: 1,
  DRY: 2,
  BOTH: 3,
} as const;

/** Sure Petcare marketing names for cloud `product_id` (surepetcare.com). */
const SUREPET_PRODUCT_MODEL_NAMES: ReadonlyMap<number, string> = new Map<
  ProductIdValue,
  string
>([
  [ProductId.HUB, 'Hub'],
  [ProductId.PET_DOOR, 'Microchip Pet Door'],
  [ProductId.FEEDER_CONNECT, 'Microchip Pet Feeder Connect'],
  [ProductId.DUAL_SCAN_CONNECT, 'Microchip Cat Flap Connect'],
  [ProductId.POSEIDON_CONNECT, 'Felaqua Connect'],
  [ProductId.DUAL_SCAN_PET_DOOR, 'Microchip Pet Door Connect'],
]);

export function resolveSurePetProductModelName(
  productId: number,
): string | undefined {
  return SUREPET_PRODUCT_MODEL_NAMES.get(productId);
}

export const SurePetSyncConfigSchema = Type.Object({
  last_timeline_since_id: Type.Optional(Type.Number()),
  /** One-time full timeline parse after feeder payload shape support (type 22 weights). */
  feeding_timeline_backfill_done: Type.Optional(Type.Boolean()),
  /**
   * Resume point for that one-time walk, set after each page it stores and
   * cleared when it finishes. A full walk is ~120 requests; without this, a
   * rate limit or a restart at page 90 threw away all ninety.
   */
  timeline_backfill_before_id: Type.Optional(Type.Number()),
});
export type SurePetSyncConfig = Static<typeof SurePetSyncConfigSchema>;

/**
 * User-supplied account settings. Stored in `provider_account.config`, editable
 * from the UI, and validated at the API boundary. Must never hold credentials
 * the provider obtained at runtime — those live in {@link SurePetRuntimeStateSchema}.
 */
export const SurePetAccountConfigSchema = Type.Object({
  email: Type.String(),
  password: Type.String(),
  pet_links: Type.Optional(Type.Array(ProviderPetLinkSchema)),
});
export type SurePetAccountConfig = Static<typeof SurePetAccountConfigSchema>;

/**
 * Provider-managed runtime state. Stored in `provider_account.runtime_state`,
 * written only by SurePetAccountManager, and never sent to the client.
 */
export const SurePetRuntimeStateSchema = Type.Object({
  /** Stable client-install identity (a randomUUID), not a device. */
  device_id: Type.Optional(Type.String()),
  token: Type.Optional(Type.String()),
  household_id: Type.Optional(Type.Number()),
  sync: Type.Optional(SurePetSyncConfigSchema),
});
export type SurePetRuntimeState = Static<typeof SurePetRuntimeStateSchema>;

export const SurePetFeederConfigSchema = Type.Object({
  product_id: Type.Number(),
  household_id: Type.Number(),
  serial_number: Type.Optional(Type.String()),
});
export type SurePetFeederConfig = Static<typeof SurePetFeederConfigSchema>;

export const SurePetBowlSettingSchema = Type.Object({
  food_type: Type.Optional(Type.Number()),
  target: Type.Optional(Type.Number()),
});
export type SurePetBowlSetting = Static<typeof SurePetBowlSettingSchema>;

export const SurePetBowlStatusSchema = Type.Object({
  position: Type.Optional(Type.Number()),
  current_weight: Type.Optional(Type.Number()),
  food_type: Type.Optional(Type.Number()),
});
export type SurePetBowlStatus = Static<typeof SurePetBowlStatusSchema>;

export const SureFeederStateSchema = Type.Object({
  bowl_status: Type.Array(SurePetBowlStatusSchema),
  bowl_type: Type.Optional(Type.Number()),
  bowl_type_label: Type.Optional(Type.String()),
  bowl_settings: Type.Optional(Type.Array(SurePetBowlSettingSchema)),
  fill_percentages: Type.Optional(
    Type.Object({
      total: Type.Union([Type.Number(), Type.Null()]),
      per_bowl: Type.Record(
        Type.String(),
        Type.Union([Type.Number(), Type.Null()]),
      ),
    }),
  ),
  lid_close_delay: Type.Optional(Type.Number()),
  training_mode: Type.Optional(Type.Number()),
  device_rssi: Type.Optional(Type.Number()),
  battery_percent: Type.Optional(Type.Number()),
  last_refreshed_at: Type.Optional(Type.String()),
});
export type SureFeederState = Static<typeof SureFeederStateSchema>;

/** Wire shape for live feeder state on GetDeviceResponse.state */
export const SurePetDeviceStateSchema = Type.Intersect([
  Type.Object({ provider: Type.Literal('surepet') }),
  SureFeederStateSchema,
]);
export type SurePetDeviceState = Static<typeof SurePetDeviceStateSchema>;
