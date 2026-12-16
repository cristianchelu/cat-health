// Ported from pypetkitapi/media.py (MediaManager)

import {
  constructPetKitVideoUrl,
  getDateFromTimestamp,
  getRecordTimestamp,
} from './helpers.ts';
import {
  PETKIT_FEEDER_RECORD_TYPES,
  PetKitMediaType,
  PetKitRecordType,
  type PetKitFeederMediaRecords,
  type PetKitLitterMediaRecord,
  type PetKitMediaCloud,
  type PetKitMediaFile,
} from './types.ts';

type MediaIndexKey = `${string}:${PetKitMediaType}`;

function mediaIndexKey(
  eventId: string,
  mediaType: PetKitMediaType,
): MediaIndexKey {
  return `${eventId}:${mediaType}`;
}

function resolveLitterRecordType(
  record: PetKitLitterMediaRecord,
): PetKitRecordType {
  if (record.enumEventType === 'pet_detect') {
    return PetKitRecordType.PET;
  }

  return PetKitRecordType.TOILETING;
}

export class PetKitCloudMediaManager {
  private readonly mediaTable: PetKitMediaFile[] = [];
  private readonly mediaIndex = new Map<MediaIndexKey, PetKitMediaFile>();
  private debugTest = false;

  setDebugTest(enabled: boolean): void {
    this.debugTest = enabled;
  }

  clear(): void {
    this.mediaTable.length = 0;
    this.mediaIndex.clear();
  }

  getMedia(
    eventId: string,
    mediaType: PetKitMediaType,
  ): PetKitMediaFile | undefined {
    return this.mediaIndex.get(mediaIndexKey(eventId, mediaType));
  }

  listMediaFiles(): readonly PetKitMediaFile[] {
    return this.mediaTable;
  }

  indexLitterRecords(options: {
    deviceId: number;
    userId: number;
    deviceType: string;
    records: PetKitLitterMediaRecord[];
    subscriptionActive: boolean;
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

      const eventType = resolveLitterRecordType(record);
      const dateStr = getDateFromTimestamp(timestamp);
      const filepath = `${options.deviceId}/${dateStr}/${eventType}`;
      const eventId = `${options.deviceId}_${timestamp}`;

      mediaFiles.push({
        eventId,
        eventType,
        deviceId: options.deviceId,
        userId: options.userId,
        image: record.preview ?? null,
        video: constructPetKitVideoUrl(
          options.deviceType,
          record,
          options.userId,
          options.subscriptionActive,
          { debugTest: this.debugTest },
        ),
        filepath,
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
          userId: options.userId,
          image: wasteImage.shitPicture,
          video: null,
          filepath: `${options.deviceId}/${dateStr}/${PetKitRecordType.WASTE_CHECK}`,
          aesKey: wasteImage.shitAesKey,
          timestamp,
        });
      }
    }

    return mediaFiles;
  }

  indexFeederRecords(options: {
    deviceId: number;
    userId: number;
    deviceType: string;
    records: PetKitFeederMediaRecords | null | undefined;
    subscriptionActive: boolean;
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

          const dateStr = getDateFromTimestamp(timestamp);
          const filepath = `${options.deviceId}/${dateStr}/${recordType}`;

          mediaFiles.push({
            eventId: item.eventId,
            eventType: recordType,
            deviceId: options.deviceId,
            userId: options.userId,
            image: item.preview ?? null,
            video: constructPetKitVideoUrl(
              options.deviceType,
              item,
              options.userId,
              options.subscriptionActive,
              { debugTest: this.debugTest },
            ),
            filepath,
            aesKey: item.aesKey,
            timestamp,
          });

          if (recordType === PetKitRecordType.EAT) {
            if (item.preview1) {
              mediaFiles.push({
                eventId: item.eventId,
                eventType: PetKitRecordType.DISH_BEFORE,
                deviceId: options.deviceId,
                userId: options.userId,
                image: item.preview1,
                video: null,
                filepath: `${options.deviceId}/${dateStr}/${PetKitRecordType.DISH_BEFORE}`,
                aesKey: item.aesKey,
                timestamp,
              });
            }

            if (item.preview2) {
              mediaFiles.push({
                eventId: item.eventId,
                eventType: PetKitRecordType.DISH_AFTER,
                deviceId: options.deviceId,
                userId: options.userId,
                image: item.preview2,
                video: null,
                filepath: `${options.deviceId}/${dateStr}/${PetKitRecordType.DISH_AFTER}`,
                aesKey: item.aesKey,
                timestamp,
              });
            }
          }
        }
      }
    }

    return mediaFiles;
  }

  listMissingCloudMedia(
    cloudMedia: PetKitMediaCloud[],
    downloadTypes: PetKitMediaType[],
    eventTypes: PetKitRecordType[],
  ): PetKitMediaCloud[] {
    if (downloadTypes.length === 0 || eventTypes.length === 0) {
      return [];
    }

    return cloudMedia.filter((entry) =>
      this.shouldDownloadCloudMedia(entry, downloadTypes, eventTypes),
    );
  }

  addLocalMediaFile(mediaFile: PetKitMediaFile): void {
    this.mediaTable.push(mediaFile);
    this.mediaIndex.set(
      mediaIndexKey(mediaFile.eventId, mediaFile.mediaType),
      mediaFile,
    );
  }

  private shouldDownloadCloudMedia(
    mediaCloud: PetKitMediaCloud,
    downloadTypes: PetKitMediaType[],
    eventTypes: PetKitRecordType[],
  ): boolean {
    if (!eventTypes.includes(mediaCloud.eventType)) {
      return false;
    }

    const missingImage = this.isCloudMediaTypeMissing(
      mediaCloud,
      downloadTypes,
      PetKitMediaType.IMAGE,
    );
    const missingVideo = this.isCloudMediaTypeMissing(
      mediaCloud,
      downloadTypes,
      PetKitMediaType.VIDEO,
    );

    return missingImage || missingVideo;
  }

  private isCloudMediaTypeMissing(
    mediaCloud: PetKitMediaCloud,
    downloadTypes: PetKitMediaType[],
    mediaType: PetKitMediaType,
  ): boolean {
    const source =
      mediaType === PetKitMediaType.IMAGE ? mediaCloud.image : mediaCloud.video;

    return Boolean(
      source &&
      downloadTypes.includes(mediaType) &&
      !this.mediaIndex.has(mediaIndexKey(mediaCloud.eventId, mediaType)),
    );
  }
}
