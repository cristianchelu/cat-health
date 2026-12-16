import { requireShape } from '../../responseShape.ts';
import { PETKIT_API_PATHS } from '../const/endpoints.ts';
import {
  LiveFeedResponseCheck,
  type LiveFeedWire,
} from '../responseSchemas.ts';
import type { PetKitCloudDevice } from './device.ts';

export interface LiveFeed {
  channelId: string | null;
  appRtmUserId: string | null;
  devRtmUserId: string | null;
  rtcToken: string | null;
  rtmToken: string | null;
  uid: number | null;
}

function normalizeLiveFeed(response: LiveFeedWire): LiveFeed {
  let uid = response.uid ?? null;
  if (uid == null && response.appRtmUserId) {
    const parsed = Number(response.appRtmUserId.split('_')[1]);
    if (!Number.isNaN(parsed)) uid = parsed;
  }

  return {
    channelId: response.channelId ?? null,
    appRtmUserId: response.appRtmUserId ?? null,
    devRtmUserId: response.devRtmUserId ?? null,
    rtcToken: response.rtcToken ?? null,
    rtmToken: response.rtmToken ?? null,
    uid,
  };
}

/** A live-feed reply, or a `ResponseShapeError` naming `request`. */
export function readLiveFeed(value: unknown, request: string): LiveFeed {
  return normalizeLiveFeed(requireShape(LiveFeedResponseCheck, value, request));
}

export function buildLiveFeedRequest(device: PetKitCloudDevice): {
  path: string;
  params: Record<string, string | number>;
} {
  return {
    path: `${device.deviceType}/${PETKIT_API_PATHS.liveFeed}`,
    params: {
      definition: 2,
      deviceId: device.deviceId,
    },
  };
}
