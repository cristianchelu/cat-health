import { Type, type Static } from '@fastify/type-provider-typebox';
import { DeviceTypeSchema } from '../../constants/devices.ts';
import {
  ProviderCapabilitiesSchema,
  ProviderCategorySchema,
} from './integrations.ts';
import {
  DeviceRecognitionConfigSchema,
  DeviceRecognitionLinkSchema,
} from './inference.ts';
import { EventCauseSchema } from './events.ts';
import { DeviceSignalSchema } from './deviceSignals.ts';
import { StoredSecretsSchema } from './secretConfig.ts';
import { DeviceControlsSchema } from './deviceControls.ts';

export const DeviceStatusSchema = Type.Union([
  Type.Literal('online'),
  Type.Literal('offline'),
  Type.Literal('error'),
  Type.Literal('unknown'),
]);
export type DeviceStatus = Static<typeof DeviceStatusSchema>;

export const EntityDisplayCategorySchema = Type.Union([
  Type.Literal('primary'),
  Type.Literal('config'),
  Type.Literal('diagnostic'),
]);
export type EntityDisplayCategory = Static<typeof EntityDisplayCategorySchema>;

// TODO: More expressive schema
export const EntitySchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  type: Type.Union([
    Type.Literal('sensor'),
    Type.Literal('binary_sensor'),
    Type.Literal('switch'),
    Type.Literal('number'),
    Type.Literal('select'),
    Type.Literal('text_sensor'),
    Type.Literal('button'),
    Type.String(),
  ]),
  value: Type.Unknown(),
  unit: Type.Optional(Type.String()),
  options: Type.Optional(Type.Array(Type.String())),
  min: Type.Optional(Type.Number()),
  max: Type.Optional(Type.Number()),
  step: Type.Optional(Type.Number()),
  onLabel: Type.Optional(Type.String()),
  offLabel: Type.Optional(Type.String()),
  /** Normalized from ESPHome `entityCategory` for dashboard sections */
  category: Type.Optional(EntityDisplayCategorySchema),
  deviceClass: Type.Optional(Type.String()),
  icon: Type.Optional(Type.String()),
  objectId: Type.Optional(Type.String()),
  /** ESPHome sensor list: decimal places for display (protobuf `accuracy_decimals`). */
  accuracyDecimals: Type.Optional(Type.Number()),
});
export type EntityDTO = Static<typeof EntitySchema>;

// --- Providers ---

export const ProviderInfoSchema = Type.Object({
  name: Type.String(),
  internal: Type.Boolean(),
  category: ProviderCategorySchema,
  capabilities: ProviderCapabilitiesSchema,
});
export type ProviderInfoDTO = Static<typeof ProviderInfoSchema>;

export const GetProvidersResponseSchema = Type.Array(ProviderInfoSchema);
export type GetProvidersResponseDTO = Static<typeof GetProvidersResponseSchema>;

// --- Provider Accounts ---

/**
 * Where a running account stands with its remote. `unavailable` is retried by
 * the server on its own; `failed` waits for the user to edit or retry it.
 */
export const ProviderAccountHealthStateSchema = Type.Union([
  Type.Literal('starting'),
  Type.Literal('ok'),
  Type.Literal('unavailable'),
  Type.Literal('failed'),
]);
export type ProviderAccountHealthState = Static<
  typeof ProviderAccountHealthStateSchema
>;

export const ProviderAccountHealthSchema = Type.Object({
  state: ProviderAccountHealthStateSchema,
  reason: Type.Optional(Type.String()),
  /** When the account entered this state. */
  since: Type.String(),
  /** Set while `unavailable`: when the next attempt runs. */
  next_retry_at: Type.Optional(Type.String()),
  /** Consecutive failed attempts. */
  attempts: Type.Optional(Type.Number()),
});
export type ProviderAccountHealthDTO = Static<
  typeof ProviderAccountHealthSchema
>;

export const ProviderAccountSchema = Type.Object({
  id: Type.Number(),
  provider: Type.String(),
  name: Type.String(),
  /** Without its secrets, which `stored_secrets` names. */
  config: Type.Unknown(),
  stored_secrets: StoredSecretsSchema,
  enabled: Type.Boolean(),
  internal: Type.Boolean(),
  created_at: Type.String(),
  updated_at: Type.String(),
  /** `null` while the account is switched off. */
  health: Type.Union([ProviderAccountHealthSchema, Type.Null()]),
});
export type ProviderAccountDTO = Static<typeof ProviderAccountSchema>;

export const GetProviderAccountsResponseSchema = Type.Array(
  ProviderAccountSchema,
);
export type GetProviderAccountsResponseDTO = Static<
  typeof GetProviderAccountsResponseSchema
>;

export const PostProviderAccountRequestSchema = Type.Object({
  provider: Type.String(),
  name: Type.String(),
  config: Type.Record(Type.String(), Type.Unknown()),
});
export type PostProviderAccountRequestDTO = Static<
  typeof PostProviderAccountRequestSchema
>;

export const PatchProviderAccountRequestSchema = Type.Object({
  name: Type.Optional(Type.String()),
  config: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  enabled: Type.Optional(Type.Boolean()),
});
export type PatchProviderAccountRequestDTO = Static<
  typeof PatchProviderAccountRequestSchema
>;

export const GetProviderAccountParamsSchema = Type.Object({
  id: Type.Number(),
});
export type GetProviderAccountParamsDTO = Static<
  typeof GetProviderAccountParamsSchema
>;

// --- Discovery ---

export const DiscoveredDeviceSchema = Type.Object({
  externalId: Type.String(),
  name: Type.String(),
  /** Vendor marketing name when the provider can resolve one. */
  modelName: Type.Optional(Type.String()),
  /** Omitted when the SKU is not mapped to a catalog device type. */
  type: Type.Optional(DeviceTypeSchema),
  config: Type.Record(Type.String(), Type.Unknown()),
  /** Omitted or true = importable; false = listed but not importable. */
  supported: Type.Optional(Type.Boolean()),
});
export type DiscoveredDeviceDTO = Static<typeof DiscoveredDeviceSchema>;

export const GetDiscoveredDevicesResponseSchema = Type.Array(
  DiscoveredDeviceSchema,
);
export type GetDiscoveredDevicesResponseDTO = Static<
  typeof GetDiscoveredDevicesResponseSchema
>;

// --- Devices ---

export const GetDeviceParamsSchema = Type.Object({ id: Type.Number() });
export type GetDeviceParamsDTO = Static<typeof GetDeviceParamsSchema>;

export const DeviceCameraCropSchema = Type.Object({
  left: Type.Number(),
  top: Type.Number(),
  width: Type.Number(),
  height: Type.Number(),
});
export type DeviceCameraCrop = Static<typeof DeviceCameraCropSchema>;

export const DeviceCameraSnapshotConfigSchema = Type.Object({
  /** Seconds between frames during activity. Omit or 0 = single shot at activity start. */
  intervalSec: Type.Optional(Type.Number()),
  /** Seconds to wait before the first frame (default 0). */
  firstFrameDelaySec: Type.Optional(Type.Number()),
});
export type DeviceCameraSnapshotConfigDTO = Static<
  typeof DeviceCameraSnapshotConfigSchema
>;

export const DeviceCameraConfigSchema = Type.Object({
  crop: Type.Optional(DeviceCameraCropSchema),
  rotate: Type.Optional(Type.Number()),
  /** Which media to acquire, e.g. ['snapshot', 'recording']. Defaults to ['snapshot']. */
  acquisitionTypes: Type.Optional(Type.Array(Type.String())),
  /** Seconds to wait after event ends before fetching recording (e.g. for cameras with minimum clip duration). */
  fetchDelay: Type.Optional(Type.Number()),
  /** Snapshot capture options; timelapse when intervalSec > 0. */
  snapshot: Type.Optional(DeviceCameraSnapshotConfigSchema),
  /**
   * Seconds between idle last-frame polls for this watching device.
   * Omit for 2s; 0 means do not poll.
   */
  previewIntervalSec: Type.Optional(Type.Number()),
});
export type DeviceCameraConfigDTO = Static<typeof DeviceCameraConfigSchema>;

export const DeviceCameraLinkSchema = Type.Object({
  camera_id: Type.Number(),
  config: Type.Optional(DeviceCameraConfigSchema),
});
export type DeviceCameraLinkDTO = Static<typeof DeviceCameraLinkSchema>;

export const GetDeviceResponseSchema = Type.Object({
  id: Type.Number(),
  provider_account_id: Type.Number(),
  provider: Type.String(),
  external_id: Type.String(),
  name: Type.String(),
  type: DeviceTypeSchema,
  /** Without its secrets, which `stored_secrets` names. */
  config: Type.Unknown(),
  stored_secrets: StoredSecretsSchema,
  /** The device's own switch — what the settings form writes. */
  enabled: Type.Boolean(),
  /**
   * Its account's switch, mirrored here so a client can tell which of the two
   * is off without joining the account list.
   */
  account_enabled: Type.Boolean(),
  /** Its account's health state, so an offline device can say why. */
  account_health_state: Type.Union([
    ProviderAccountHealthStateSchema,
    Type.Null(),
  ]),
  last_seen: Type.Union([Type.String(), Type.Null()]),
  status: Type.Union([DeviceStatusSchema, Type.Null()]),
  /** The product as its maker names it, or `null` where the provider does not know. */
  model: Type.Union([Type.String(), Type.Null()]),
  state: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  /**
   * Normalized device health, extracted by the provider. Vendor-neutral, so
   * the devices grid ranks it without knowing the hardware.
   */
  signals: Type.Optional(Type.Array(DeviceSignalSchema)),
  /** What can be written to the device; absent when it accepts no writes. */
  controls: Type.Optional(DeviceControlsSchema),
  reference_media: Type.Optional(
    Type.Record(
      Type.String(),
      Type.Array(Type.Object({ id: Type.Number(), file_path: Type.String() })),
    ),
  ),
  /**
   * The camera this device records through, or `null` when it has none.
   *
   * Required and nullable rather than optional: optional means "may be
   * absent", which a handler satisfies by simply forgetting the join — and
   * that is exactly what happened, silently, for every device the list route
   * returned. Nullable makes the compiler ask every route what the answer is.
   */
  /** Whether the device streams live video, which its Camera tab then offers. */
  live_feed: Type.Boolean(),
  camera_link: Type.Union([DeviceCameraLinkSchema, Type.Null()]),
  /**
   * The recognition attachment this device is watched by, or `null` when it
   * has none. Required and nullable for the same reason `camera_link` is: an
   * optional field is satisfied by a handler that simply forgets the join.
   */
  recognition: Type.Union([DeviceRecognitionLinkSchema, Type.Null()]),
  created_at: Type.String(),
  updated_at: Type.String(),
});
export type GetDeviceResponseDTO = Static<typeof GetDeviceResponseSchema>;

export const PutDeviceCameraRequestSchema = DeviceCameraLinkSchema;
export type PutDeviceCameraRequestDTO = Static<
  typeof PutDeviceCameraRequestSchema
>;

export const PatchDeviceCameraRequestSchema = Type.Object({
  config: Type.Optional(DeviceCameraConfigSchema),
});
export type PatchDeviceCameraRequestDTO = Static<
  typeof PatchDeviceCameraRequestSchema
>;

export const PutDeviceRecognitionRequestSchema = DeviceRecognitionLinkSchema;
export type PutDeviceRecognitionRequestDTO = Static<
  typeof PutDeviceRecognitionRequestSchema
>;

export const PatchDeviceRecognitionRequestSchema = Type.Object({
  config: DeviceRecognitionConfigSchema,
});
export type PatchDeviceRecognitionRequestDTO = Static<
  typeof PatchDeviceRecognitionRequestSchema
>;

/**
 * List items omit `state` and `controls`.
 *
 * `state` is the controller's full payload, which for an ESPHome device is its
 * entire entity table, and `controls` is sized like it. The grid renders
 * `signals` instead; both remain on the single-device response for the detail
 * page.
 */
export const DeviceListItemSchema = Type.Omit(GetDeviceResponseSchema, [
  'state',
  'controls',
]);
export type DeviceListItemDTO = Static<typeof DeviceListItemSchema>;

export const GetDevicesResponseSchema = Type.Array(DeviceListItemSchema);
export type GetDevicesResponseDTO = Static<typeof GetDevicesResponseSchema>;

export const DevicePreviewLayoutCellSchema = Type.Object({
  id: Type.Number(),
  x: Type.Number(),
  y: Type.Number(),
});
export type DevicePreviewLayoutCellDTO = Static<
  typeof DevicePreviewLayoutCellSchema
>;

export const GetDevicePreviewsResponseSchema = Type.Object({
  generation: Type.Number(),
  cell_size: Type.Number(),
  columns: Type.Number(),
  width: Type.Number(),
  height: Type.Number(),
  devices: Type.Array(DevicePreviewLayoutCellSchema),
});
export type GetDevicePreviewsResponseDTO = Static<
  typeof GetDevicePreviewsResponseSchema
>;

export const PostDeviceRequestSchema = Type.Object({
  provider_account_id: Type.Number(),
  external_id: Type.String(),
  name: Type.String(),
  type: DeviceTypeSchema,
  config: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
});
export type PostDeviceRequestDTO = Static<typeof PostDeviceRequestSchema>;

export const PatchDeviceRequestSchema = Type.Object({
  name: Type.Optional(Type.String()),
  enabled: Type.Optional(Type.Boolean()),
  config: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
});
export type PatchDeviceRequestDTO = Static<typeof PatchDeviceRequestSchema>;

export const WaterFountainStateSchema = Type.Object({
  /** Water Level Percentage */
  waterLevel: Type.Number(),
  /** Whether the device has an integrated camera */
  hasCamera: Type.Optional(Type.Boolean()),
});
export type WaterFountainState = Static<typeof WaterFountainStateSchema>;

// --- Pet Recognition Testing ---

export const PostDeviceTestIdentifyRequestSchema = Type.Object({
  media_id: Type.Number(),
});
export type PostDeviceTestIdentifyRequestDTO = Static<
  typeof PostDeviceTestIdentifyRequestSchema
>;

export const PostDeviceTestIdentifyResponseSchema = Type.Object({
  pet_id: Type.Union([Type.Number(), Type.Null()]),
  pet_name: Type.String(),
  /** A non-pet cause only when the model said so; failing to look reports `unknown`. */
  caused_by: EventCauseSchema,
  raw_response: Type.String(),
});
export type PostDeviceTestIdentifyResponseDTO = Static<
  typeof PostDeviceTestIdentifyResponseSchema
>;

// --- Litterbox visit re-identification ---

export const ReidentifyLitterboxVisitsQuerySchema = Type.Object({
  after: Type.Optional(Type.String({ format: 'date-time' })),
});
export type ReidentifyLitterboxVisitsQueryDTO = Static<
  typeof ReidentifyLitterboxVisitsQuerySchema
>;

export const ReidentifyLitterboxVisitsResponseSchema = Type.Object({
  processed: Type.Number(),
  updated_pet: Type.Number(),
  updated_weight: Type.Number(),
  updated_analysis: Type.Number(),
  skipped: Type.Number(),
});
export type ReidentifyLitterboxVisitsResponseDTO = Static<
  typeof ReidentifyLitterboxVisitsResponseSchema
>;
