import { type Static, Type } from '@fastify/type-provider-typebox';
import { Maybe } from '../../../../lib/responseShape.ts';

/**
 * Provider-side schemas: runtime state, device config and the wire payloads
 * the client reads. The account config is in `shared`, since the
 * registration form validates it too.
 */

export const PetLibroSyncStateSchema = Type.Object({
  /** Per `deviceSn`, where the last fully ingested window ended, ms epoch. */
  work_records: Type.Optional(Type.Record(Type.String(), Type.Number())),
});

/** Provider-managed state, stored in `provider_account.runtime_state`. */
export const PetLibroRuntimeStateSchema = Type.Object({
  token: Type.Optional(Type.String({ minLength: 1 })),
  sync: Type.Optional(PetLibroSyncStateSchema),
});
export type PetLibroRuntimeState = Static<typeof PetLibroRuntimeStateSchema>;

/** A registered device's `config`, written by discovery. */
export const PetLibroDeviceConfigSchema = Type.Object({
  product_name: Type.String(),
  product_identifier: Type.Optional(Type.String()),
  /** What one portion of this feeder's food weighs, when the user has weighed it. */
  grams_per_portion: Type.Optional(Type.Number({ exclusiveMinimum: 0 })),
});
export type PetLibroDeviceConfig = Static<typeof PetLibroDeviceConfigSchema>;

// Wire payloads. Each lists only the fields this provider reads and leaves
// additional properties open, so a field the cloud adds never fails a check;
// `PetLibroClient` validates every body against them through `responseChecks.ts`.

export const PetLibroResponseEnvelopeSchema = Type.Object({
  code: Type.Number(),
  msg: Maybe(Type.String()),
  data: Type.Optional(Type.Unknown()),
});
export type PetLibroEnvelope = Static<typeof PetLibroResponseEnvelopeSchema>;

export const PetLibroLoginResponseSchema = Type.Object({
  token: Type.String({ minLength: 1 }),
});

export const PetLibroCloudDeviceSchema = Type.Object({
  deviceSn: Type.String({ minLength: 1 }),
  productName: Type.String(),
  productIdentifier: Maybe(Type.String()),
  name: Maybe(Type.String()),
});
export type PetLibroCloudDevice = Static<typeof PetLibroCloudDeviceSchema>;

/**
 * `POST /device/device/realInfo`. Every reading is optional: one model's reply
 * carries fields another's lacks, and `petLibroSignals` says which it reads
 * for which kind of device.
 */
export const PetLibroRealInfoResponseSchema = Type.Object({
  online: Type.Optional(Type.Boolean()),
  wifiRssi: Maybe(Type.Number()),
  /** 1 on mains; otherwise on the backup battery (PETLIBRO API specification). */
  powerMode: Maybe(Type.Number()),
  /** The backup battery's charge, 0 to 100 (PETLIBRO API specification). */
  electricQuantity: Maybe(Type.Number()),
  /** The most portions one feeding command dispenses (PETLIBRO API specification). */
  maxGrainOut: Maybe(Type.Number()),
  /** A feeder's hopper: true while it holds enough food (PETLIBRO API specification). */
  surplusGrain: Maybe(Type.Boolean()),
  /** A feeder's food outlet: true while it is clear, false once it is blocked (PETLIBRO API specification). */
  grainOutletState: Maybe(Type.Boolean()),
  remainingDesiccantDays: Maybe(Type.Number()),
  changeDesiccantFrequency: Maybe(Type.Number()),
  /** A fountain's tank, in percent. */
  weightPercent: Maybe(Type.Number()),
  remainingReplacementDays: Maybe(Type.Number()),
  filterReplacementFrequency: Maybe(Type.Number()),
  remainingCleaningDays: Maybe(Type.Number()),
  machineCleaningFrequency: Maybe(Type.Number()),
  /** A litter box's waste bin: full, and in its place. */
  rubbishFullState: Maybe(Type.Boolean()),
  rubbishInplaceState: Maybe(Type.Boolean()),
  /** A litter box's litter, `GOOD` or `LOW`. */
  warehouseSurplusGrain: Maybe(Type.String()),
  deviceStoppedWorking: Maybe(Type.Boolean()),
  barnDoorError: Maybe(Type.Boolean()),
});
export type PetLibroRealInfo = Static<typeof PetLibroRealInfoResponseSchema>;

/** `POST /data/data/realInfo`: a feeder that weighs its portions names the ratio, a litter box its drum liner. */
export const PetLibroDataRealInfoResponseSchema = Type.Object({
  portionToGramRatio: Maybe(Type.Number()),
  /** `SINGLE_BOWL`, `DOUBLE_BOWL` or `SPECIAL_PET_SINGLE_BOWL` (PETLIBRO API specification). */
  bowlMode: Maybe(Type.String()),
  /** A litter box's drum liner, which PETLIBRO calls its Litter Mat. */
  remainingMatDays: Maybe(Type.Number()),
});
export type PetLibroDataRealInfo = Static<
  typeof PetLibroDataRealInfoResponseSchema
>;

/** `POST /member/pet/list` wraps its pets in an object, beside the account's `petLimit`. */
export const PetLibroPetListResponseSchema = Type.Object({
  petList: Maybe(Type.Array(Type.Unknown())),
});

export const PetLibroCloudPetSchema = Type.Object({
  id: Type.Number(),
  name: Maybe(Type.String()),
  rfid: Maybe(Type.String()),
});
export type PetLibroCloudPet = Static<typeof PetLibroCloudPetSchema>;

export const PetLibroWorkRecordSchema = Type.Object({
  /** The record's own id, stable across polls. */
  id: Type.String({ minLength: 1 }),
  type: Type.String(),
  /** What triggered the record, e.g. `FEEDING_PLAN_SUCCESS` for a scheduled meal. */
  eventType: Maybe(Type.String()),
  recordTime: Type.Number(),
  actualGrainNum: Maybe(Type.Number()),
});
export type PetLibroWorkRecord = Static<typeof PetLibroWorkRecordSchema>;

/** A day bucket; its records are checked one by one, as items of their own. */
export const PetLibroWorkRecordDaySchema = Type.Object({
  workRecords: Maybe(Type.Array(Type.Unknown())),
});
