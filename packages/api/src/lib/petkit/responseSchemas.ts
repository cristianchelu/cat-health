import { Type, type Static } from '@fastify/type-provider-typebox';
import Compile from 'typebox/compile';

import { Maybe } from '../responseShape.ts';

/*
 * What the PetKit cloud answers, as far as the code reads it. Each schema
 * names only the fields something reads and leaves the rest open, so a field
 * PetKit adds, or one nothing reads changing type, never fails a reply. The
 * client checks every reply against these through `lib/responseShape.ts`.
 */

/** A number PetKit and Agora send as a string on some endpoints. */
export const NumberOrString = Type.Union([Type.Number(), Type.String()]);

/** A list nothing has checked yet; each item is checked on its own. */
const UncheckedList = Type.Array(Type.Unknown());

export const PetKitSessionSchema = Type.Object({
  id: Type.String(),
  userId: Type.String(),
  expiresIn: Type.Number(),
  region: Maybe(Type.String()),
  createdAt: Type.String(),
});

export const PetKitSessionResponseSchema = Type.Object({
  session: PetKitSessionSchema,
});

export const PetKitRegionInfoSchema = Type.Object({
  gateway: Type.String(),
  id: Type.String(),
  name: Type.String(),
});
export type RegionInfoWire = Static<typeof PetKitRegionInfoSchema>;

export const PetKitRegionServersResponseSchema = Type.Object({
  list: UncheckedList,
});

export const PetKitCloudDeviceSchema = Type.Object({
  deviceId: Type.Number(),
  deviceType: Type.String(),
  deviceName: Maybe(Type.String()),
  groupId: Maybe(Type.Number()),
  type: Maybe(Type.Number()),
  typeCode: Maybe(Type.Number()),
  uniqueId: Maybe(Type.String()),
  createdAt: Maybe(Type.Number()),
});
export type CloudDeviceWire = Static<typeof PetKitCloudDeviceSchema>;

export const PetKitCloudPetSchema = Type.Object({
  petId: Type.Number(),
  petName: Type.String(),
  avatar: Maybe(Type.String()),
  createdAt: Maybe(Type.Number()),
});
export type CloudPetWire = Static<typeof PetKitCloudPetSchema>;

export const PetKitFamilySchema = Type.Object({
  groupId: Maybe(Type.Number()),
  name: Maybe(Type.String()),
  owner: Maybe(Type.Number()),
  expired: Maybe(Type.Boolean()),
  deviceList: Maybe(UncheckedList),
  petList: Maybe(UncheckedList),
});

/** The account's families; each one is checked on its own. */
export const PetKitFamilyListResponseSchema = UncheckedList;

/** The fields a roster entry shares across its two layouts. */
const RosterDeviceFields = {
  name: Maybe(Type.String()),
  deviceName: Maybe(Type.String()),
  createdAt: Maybe(Type.Number()),
  deviceTypeId: Maybe(Type.Number()),
  typeCode: Maybe(Type.Number()),
  deviceTypeAndId: Maybe(Type.String()),
};

/** A v2 roster entry: the device's fields at the top, its family in `type`. */
export const PetKitRosterDeviceSchema = Type.Object({
  ...RosterDeviceFields,
  id: Type.Number(),
  type: Type.String({ minLength: 1 }),
});
export type RosterDeviceWire = Static<typeof PetKitRosterDeviceSchema>;

/**
 * A legacy roster entry: the device under `data`, its family in `type` or in
 * `data.deviceType`.
 */
export const PetKitLegacyRosterDeviceSchema = Type.Object({
  type: Maybe(Type.String()),
  data: Type.Object({
    ...RosterDeviceFields,
    id: Type.Number(),
    deviceType: Maybe(Type.String()),
    type: Maybe(Type.Number()),
  }),
});
export type LegacyRosterDeviceWire = Static<
  typeof PetKitLegacyRosterDeviceSchema
>;

export const PetKitRosterEntrySchema = Type.Union([
  PetKitLegacyRosterDeviceSchema,
  PetKitRosterDeviceSchema,
]);

export const PetKitDeviceRosterResponseSchema = Type.Object({
  devices: Maybe(UncheckedList),
});

/** The device catalog's groups; each one is checked on its own. */
export const PetKitDeviceCatalogResponseSchema = UncheckedList;

export const PetKitCatalogGroupSchema = Type.Object({
  devices: Maybe(UncheckedList),
});

/** One model in the catalog, keyed by `deviceTypeId` and `typeCode`. */
export const PetKitCatalogDeviceSchema = Type.Object({
  deviceTypeId: Type.Number(),
  typeId: Maybe(Type.Number()),
  category: Maybe(Type.String()),
  labelName: Maybe(Type.String()),
  labelUrl: Maybe(Type.String()),
  seqId: Maybe(Type.Number()),
  typeCode: Maybe(Type.Number()),
});
export type CatalogDeviceWire = Static<typeof PetKitCatalogDeviceSchema>;

export const PetKitLiveFeedResponseSchema = Type.Object({
  channelId: Maybe(Type.String()),
  appRtmUserId: Maybe(Type.String()),
  devRtmUserId: Maybe(Type.String()),
  rtcToken: Maybe(Type.String()),
  rtmToken: Maybe(Type.String()),
  uid: Maybe(Type.Number()),
});
export type LiveFeedWire = Static<typeof PetKitLiveFeedResponseSchema>;

/** The Wi-Fi block every device's state carries; `rsq` is the signal, which the app warns about below -70 (PetKit app 13.9.2, `D4HomeDeviceView`). */
const PetKitWifiSchema = Type.Object({ rsq: Maybe(Type.Number()) });

/** A fault the device reports, as a code such as `blk_d`; empty when there is none. */
const PetKitErrorCodeSchema = Maybe(Type.Union([Type.String(), Type.Number()]));

/** A feeder's detail; only its state is read. */
export const PetKitFeederDetailResponseSchema = Type.Object({
  state: Maybe(
    Type.Object({
      eating: Maybe(Type.Number()),
      feeding: Maybe(Type.Number()),
      cameraStatus: Maybe(Type.Number()),
      pim: Maybe(Type.Number()),
      batteryPower: Maybe(Type.Number()),
      food: Maybe(Type.Number()),
      food1: Maybe(Type.Number()),
      food2: Maybe(Type.Number()),
      desiccantLeftDays: Maybe(Type.Number()),
      errorCode: PetKitErrorCodeSchema,
      wifi: Maybe(PetKitWifiSchema),
    }),
  ),
});
export type FeederDetailWire = Static<typeof PetKitFeederDetailResponseSchema>;

const PetKitLitterWorkStateSchema = Type.Object({
  petInTime: Maybe(Type.Number()),
  workMode: Maybe(Type.Number()),
  workProcess: Maybe(Type.Number()),
});
export type LitterWorkStateWire = Static<typeof PetKitLitterWorkStateSchema>;

/** A litter box's detail; only its state is read. */
export const PetKitLitterDetailResponseSchema = Type.Object({
  state: Maybe(
    Type.Object({
      petInTime: Maybe(Type.Number()),
      cameraStatus: Maybe(Type.Number()),
      battery: Maybe(Type.Number()),
      workState: Maybe(PetKitLitterWorkStateSchema),
      pim: Maybe(Type.Number()),
      sandLack: Maybe(Type.Boolean()),
      boxFull: Maybe(Type.Boolean()),
      boxState: Maybe(Type.Number()),
      deodorantLeftDays: Maybe(Type.Number()),
      purificationLeftDays: Maybe(Type.Number()),
      errorCode: PetKitErrorCodeSchema,
      wifi: Maybe(PetKitWifiSchema),
    }),
  ),
});
export type LitterDetailWire = Static<typeof PetKitLitterDetailResponseSchema>;

/** `EventState`, nested on a feed item: what the dispense came to. */
const PetKitFeederEventStateSchema = Type.Object({
  realAmount: Maybe(Type.Number()),
  realAmount1: Maybe(Type.Number()),
  realAmount2: Maybe(Type.Number()),
  completedAt: Maybe(NumberOrString),
  errCode: Maybe(NumberOrString),
  result: Maybe(Type.Number()),
});
export type FeederEventStateWire = Static<typeof PetKitFeederEventStateSchema>;

/** One item of a feeder record day, whichever list (eat, feed, move, pet) it is in. */
export const PetKitFeederRecordItemSchema = Type.Object({
  eventId: Maybe(Type.String()),
  deviceId: Maybe(Type.Number()),
  petId: Maybe(NumberOrString),
  eatStartTime: Maybe(Type.Number()),
  eatEndTime: Maybe(Type.Number()),
  /** Planned grams on a `feed` item. */
  amount: Maybe(Type.Number()),
  /** Planned grams per hopper on dual-hopper feeders (D4s, D4sh). */
  amount1: Maybe(Type.Number()),
  amount2: Maybe(Type.Number()),
  /** Grams eaten, D3 scale only; null on camera feeders. */
  eatWeight: Maybe(Type.Number()),
  duration: Maybe(Type.Number()),
  aesKey: Maybe(Type.String()),
  preview: Maybe(Type.String()),
  preview1: Maybe(Type.String()),
  preview2: Maybe(Type.String()),
  mediaApi: Maybe(Type.String()),
  timestamp: Maybe(Type.Number()),
  completedAt: Maybe(Type.Number()),
  startTime: Maybe(Type.Number()),
  endTime: Maybe(Type.Number()),
  state: Maybe(PetKitFeederEventStateSchema),
  /** What started the feed: 1 plan, 2 remote, 3 app, 4 the feeder's button. */
  src: Maybe(Type.Number()),
  /** 1 cancelled, 2 never started, 3 dispensing; 0 otherwise. */
  status: Maybe(Type.Number()),
  /** Seconds since midnight of the record day that the feed was set for. */
  time: Maybe(Type.Number()),
});
export type FeederRecordItemWire = Static<typeof PetKitFeederRecordItemSchema>;

export const PetKitFeederRecordDaySchema = Type.Object({
  /** `yyyyMMdd` of the records in `items`. */
  day: Maybe(Type.Number()),
  items: Maybe(UncheckedList),
});

/**
 * Feeder records come as one list of eat days, bare or wrapped in `{ list }`,
 * or as a list per kind.
 */
export const PetKitFeederRecordsResponseSchema = Type.Union([
  UncheckedList,
  Type.Object({
    list: Maybe(UncheckedList),
    eat: Maybe(UncheckedList),
    feed: Maybe(UncheckedList),
    move: Maybe(UncheckedList),
    pet: Maybe(UncheckedList),
  }),
]);

const PetKitLitterVisitContentSchema = Type.Object({
  timeIn: Maybe(Type.Number()),
  timeOut: Maybe(Type.Number()),
  petWeight: Maybe(Type.Number()),
});

const PetKitLitterMediaSubContentSchema = Type.Object({
  shitPictures: Maybe(
    Type.Array(
      Type.Object({
        shitPicture: Maybe(Type.String()),
        shitAesKey: Maybe(Type.String()),
      }),
    ),
  ),
});

const LitterRecordFields = {
  eventId: Maybe(Type.String()),
  petId: Maybe(NumberOrString),
  petName: Maybe(Type.String()),
  duration: Maybe(Type.Number()),
  content: Maybe(PetKitLitterVisitContentSchema),
  aesKey: Maybe(Type.String()),
  preview: Maybe(Type.String()),
  mediaApi: Maybe(Type.String()),
  enumEventType: Maybe(Type.String()),
  subContent: Maybe(Type.Array(PetKitLitterMediaSubContentSchema)),
};

export const PetKitLitterVisitRecordSchema = Type.Object({
  ...LitterRecordFields,
  deviceId: Maybe(Type.Number()),
  timestamp: Maybe(Type.Number()),
});
export type LitterVisitRecordWire = Static<
  typeof PetKitLitterVisitRecordSchema
>;

export const PetKitPetOutGraphEntrySchema = Type.Object({
  ...LitterRecordFields,
  time: Maybe(Type.Number()),
});
export type PetOutGraphEntryWire = Static<typeof PetKitPetOutGraphEntrySchema>;

/** A record list arrives bare or wrapped in `{ list }`. */
export const PetKitRecordListResponseSchema = Type.Union([
  UncheckedList,
  Type.Object({ list: Maybe(UncheckedList) }),
]);

export const PetKitIotInfoSchema = Type.Object({
  createdAt: Maybe(NumberOrString),
  deviceName: Maybe(Type.String()),
  deviceSecret: Maybe(Type.String()),
  id: Maybe(Type.Number()),
  iotInstanceId: Maybe(Type.String()),
  iotPlatform: Maybe(Type.String()),
  mqttHost: Maybe(Type.String()),
  mqttIp: Maybe(Type.String()),
  productKey: Maybe(Type.String()),
  regionId: Maybe(Type.String()),
  standbyMqttHost: Maybe(Type.String()),
  standbyMqttIp: Maybe(Type.String()),
  type: Maybe(Type.Number()),
});
export type IotInfoWire = Static<typeof PetKitIotInfoSchema>;

/** The v2 endpoint nests one config per platform; the v1 one is a bare config. */
export const PetKitIotConfigResponseSchema = Type.Record(
  Type.String(),
  Type.Unknown(),
);

export const PetKitNestedIotConfigSchema = Type.Object({
  ali: Maybe(PetKitIotInfoSchema),
  petkit: Maybe(PetKitIotInfoSchema),
});

export const SessionResponseCheck = Compile(PetKitSessionResponseSchema);
export const RegionServersResponseCheck = Compile(
  PetKitRegionServersResponseSchema,
);
export const RegionInfoCheck = Compile(PetKitRegionInfoSchema);
export const FamilyListResponseCheck = Compile(PetKitFamilyListResponseSchema);
export const FamilyCheck = Compile(PetKitFamilySchema);
export const CloudDeviceCheck = Compile(PetKitCloudDeviceSchema);
export const CloudPetCheck = Compile(PetKitCloudPetSchema);
export const DeviceRosterResponseCheck = Compile(
  PetKitDeviceRosterResponseSchema,
);
export const RosterEntryCheck = Compile(PetKitRosterEntrySchema);
export const DeviceCatalogResponseCheck = Compile(
  PetKitDeviceCatalogResponseSchema,
);
export const CatalogGroupCheck = Compile(PetKitCatalogGroupSchema);
export const CatalogDeviceCheck = Compile(PetKitCatalogDeviceSchema);
export const LiveFeedResponseCheck = Compile(PetKitLiveFeedResponseSchema);
export const FeederDetailResponseCheck = Compile(
  PetKitFeederDetailResponseSchema,
);
export const LitterDetailResponseCheck = Compile(
  PetKitLitterDetailResponseSchema,
);
export const FeederRecordsResponseCheck = Compile(
  PetKitFeederRecordsResponseSchema,
);
export const FeederRecordDayCheck = Compile(PetKitFeederRecordDaySchema);
export const FeederRecordItemCheck = Compile(PetKitFeederRecordItemSchema);
export const RecordListResponseCheck = Compile(PetKitRecordListResponseSchema);
export const LitterVisitRecordCheck = Compile(PetKitLitterVisitRecordSchema);
export const PetOutGraphEntryCheck = Compile(PetKitPetOutGraphEntrySchema);
export const IotConfigResponseCheck = Compile(PetKitIotConfigResponseSchema);
export const NestedIotConfigCheck = Compile(PetKitNestedIotConfigSchema);
export const IotInfoCheck = Compile(PetKitIotInfoSchema);
