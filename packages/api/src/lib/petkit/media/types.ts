// Ported from pypetkitapi/media.py and pypetkitapi/const.py

export const PetKitMediaType = {
  IMAGE: 'jpg',
  VIDEO: 'mp4',
} as const;

export type PetKitMediaType =
  (typeof PetKitMediaType)[keyof typeof PetKitMediaType];

export const PetKitRecordType = {
  EAT: 'eat',
  FEED: 'feed',
  MOVE: 'move',
  PET: 'pet',
  TOILETING: 'toileting',
  WASTE_CHECK: 'waste_check',
  DISH_BEFORE: 'dish_before',
  DISH_AFTER: 'dish_after',
} as const;

export type PetKitRecordType =
  (typeof PetKitRecordType)[keyof typeof PetKitRecordType];

export const PETKIT_FEEDER_RECORD_TYPES = [
  PetKitRecordType.EAT,
  PetKitRecordType.FEED,
  PetKitRecordType.MOVE,
  PetKitRecordType.PET,
] as const;

export interface PetKitMediaCloud {
  eventId: string;
  eventType: PetKitRecordType;
  deviceId: number;
  userId: number;
  image: string | null;
  video: string | null;
  filepath: string;
  aesKey: string;
  timestamp: number;
}

export interface PetKitMediaFile {
  eventId: string;
  deviceId: number;
  timestamp: number;
  mediaType: PetKitMediaType;
  eventType: PetKitRecordType;
  fullFilePath: string;
}

export interface PetKitFeederMediaItem {
  eventId?: string | null;
  aesKey?: string | null;
  preview?: string | null;
  preview1?: string | null;
  preview2?: string | null;
  mediaApi?: string | null;
  timestamp?: number | null;
  completedAt?: number | null;
  eatStartTime?: number | null;
  eatEndTime?: number | null;
  startTime?: number | null;
  endTime?: number | null;
  time?: number | null;
}

export type PetKitFeederMediaDay = {
  items?: PetKitFeederMediaItem[] | null;
};

export type PetKitFeederMediaRecords = {
  eat?: PetKitFeederMediaDay[] | null;
  feed?: PetKitFeederMediaDay[] | null;
  move?: PetKitFeederMediaDay[] | null;
  pet?: PetKitFeederMediaDay[] | null;
};

export interface PetKitLitterWasteImage {
  shitPicture?: string | null;
  shitAesKey?: string | null;
}

export interface PetKitLitterMediaSubContent {
  shitPictures?: PetKitLitterWasteImage[] | null;
}

export interface PetKitLitterMediaRecord {
  eventId?: string | null;
  aesKey?: string | null;
  preview?: string | null;
  mediaApi?: string | null;
  timestamp?: number | null;
  enumEventType?: string | null;
  subContent?: PetKitLitterMediaSubContent[] | null;
}
