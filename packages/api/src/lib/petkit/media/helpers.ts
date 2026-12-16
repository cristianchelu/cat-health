// Ported from pypetkitapi/media.py (MediaManager helpers)

import { format } from 'date-fns';
import { PETKIT_API_PATHS } from '../const/endpoints.ts';
import type {
  PetKitFeederMediaItem,
  PetKitLitterMediaRecord,
} from './types.ts';

export function getDateFromTimestamp(
  timestamp: number | null | undefined,
): string {
  if (!timestamp) {
    return 'unknown';
  }

  return format(new Date(timestamp * 1000), 'yyyyMMdd');
}

export function isPetKitSubscriptionActive(
  workIndate: number | null | undefined,
  now = Date.now(),
): boolean {
  if (!workIndate) {
    return false;
  }

  return workIndate * 1000 > now;
}

export function getRecordTimestamp(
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

export function constructPetKitVideoUrl(
  deviceType: string,
  eventData: PetKitFeederMediaItem | PetKitLitterMediaRecord,
  userId: number,
  subscriptionActive: boolean,
  options?: { debugTest?: boolean },
): string | null {
  if (
    !eventData.mediaApi ||
    !userId ||
    !(options?.debugTest || subscriptionActive)
  ) {
    return null;
  }

  const parsed = new URL(eventData.mediaApi);
  const params = parsed.searchParams;
  const startTime = params.get('startTime');
  const deviceId = params.get('deviceId');
  const mark = params.get('mark');

  if (!startTime || !deviceId || !mark) {
    return null;
  }

  let url = `/${deviceType}/${PETKIT_API_PATHS.cloudVideo}?startTime=${startTime}&deviceId=${deviceId}&userId=${userId}&mark=${mark}`;

  if ('eatEndTime' in eventData && eventData.eatEndTime != null) {
    url += `&endTime=${eventData.eatEndTime}`;
  }

  return url;
}
