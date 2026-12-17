// Ported from pypetkitapi/media.py (MediaManager)

import {
  PETKIT_FEEDER_RECORD_TYPES,
  PetKitRecordType,
  type PetKitFeederMediaItem,
  type PetKitFeederMediaRecords,
  type PetKitLitterMediaRecord,
  type PetKitMediaCloud,
} from './types.ts';

function getRecordTimestamp(
  item: PetKitFeederMediaItem | PetKitLitterMediaRecord,
): number | null {
  return (
    item.timestamp ??
    ('completedAt' in item ? item.completedAt : null) ??
    ('eatStartTime' in item ? item.eatStartTime : null) ??
    ('eatEndTime' in item ? item.eatEndTime : null) ??
    ('startTime' in item ? item.startTime : null) ??
    ('endTime' in item ? item.endTime : null) ??
    ('time' in item ? item.time : null) ??
    null
  );
}

function resolveLitterRecordType(
  record: PetKitLitterMediaRecord,
): PetKitRecordType {
  if (record.enumEventType === 'pet_detect') {
    return PetKitRecordType.PET;
  }

  return PetKitRecordType.TOILETING;
}

/** The pictures a litter box's records carry, waste-check images included. */
export function indexLitterMedia(options: {
  deviceId: number;
  records: PetKitLitterMediaRecord[];
}): PetKitMediaCloud[] {
  const mediaFiles: PetKitMediaCloud[] = [];

  for (const record of options.records) {
    if (!record.aesKey) {
      continue;
    }

    const timestamp = getRecordTimestamp(record);
    if (timestamp == null) {
      continue;
    }

    const eventId = `${options.deviceId}_${timestamp}`;

    mediaFiles.push({
      eventId,
      eventType: resolveLitterRecordType(record),
      deviceId: options.deviceId,
      image: record.preview ?? null,
      aesKey: record.aesKey,
      timestamp,
    });

    const wasteImages = record.subContent ?? [];
    for (const subRecord of wasteImages) {
      const pictures = subRecord.shitPictures ?? [];
      const wasteImage = pictures[2];
      if (!wasteImage?.shitPicture || !wasteImage.shitAesKey) {
        continue;
      }

      mediaFiles.push({
        eventId,
        eventType: PetKitRecordType.WASTE_CHECK,
        deviceId: options.deviceId,
        image: wasteImage.shitPicture,
        aesKey: wasteImage.shitAesKey,
        timestamp,
      });
    }
  }

  return mediaFiles;
}

/** The pictures a feeder's records carry, the bowl before and after a meal included. */
export function indexFeederMedia(options: {
  deviceId: number;
  records: PetKitFeederMediaRecords | null | undefined;
}): PetKitMediaCloud[] {
  if (!options.records) {
    return [];
  }

  const mediaFiles: PetKitMediaCloud[] = [];

  for (const recordType of PETKIT_FEEDER_RECORD_TYPES) {
    const days = options.records[recordType] ?? [];
    for (const day of days) {
      for (const item of day.items ?? []) {
        if (!item.eventId || !item.aesKey) {
          continue;
        }

        const timestamp = getRecordTimestamp(item);
        if (timestamp == null) {
          continue;
        }

        const entry = {
          eventId: item.eventId,
          deviceId: options.deviceId,
          aesKey: item.aesKey,
          timestamp,
        };

        mediaFiles.push({
          ...entry,
          eventType: recordType,
          image: item.preview ?? null,
        });

        if (recordType === PetKitRecordType.EAT) {
          if (item.preview1) {
            mediaFiles.push({
              ...entry,
              eventType: PetKitRecordType.DISH_BEFORE,
              image: item.preview1,
            });
          }

          if (item.preview2) {
            mediaFiles.push({
              ...entry,
              eventType: PetKitRecordType.DISH_AFTER,
              image: item.preview2,
            });
          }
        }
      }
    }
  }

  return mediaFiles;
}
