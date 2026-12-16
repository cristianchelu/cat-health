// Builds a provider-neutral live feed session from PetKit + Agora data.

import type { LiveFeed } from '../types/liveFeed.ts';
import { AGORA_APP_ID, AGORA_RESPONSE_FLAGS } from './constants.ts';
import {
  chooseAgoraServer,
  getAgoraGatewayAddresses,
  getAgoraIceServers,
  toAgoraApResponse,
  type AgoraEdgeAddress,
  type AgoraFetch,
  type AgoraResponse,
} from './agoraApi.ts';
import type { LiveFrameIceServer } from './liveFrameGrab.ts';

export interface LiveFeedSession {
  channelId: string;
  participantId: string;
  deviceParticipantId: string;
  rtcToken: string;
  rtmToken: string;
  uid: number;
  iceServers: LiveFrameIceServer[];
  gatewayAddresses: AgoraEdgeAddress[];
  signalingAppId: string;
  apResponse: Record<string, unknown>;
}

/** A live feed with every field a session needs. */
interface ReadyLiveFeed {
  channelId: string;
  rtcToken: string;
  rtmToken: string;
  appRtmUserId: string;
  devRtmUserId: string;
  uid: number;
}

/** The feed, or null when the cloud left out something a session needs. */
function readyLiveFeed(liveFeed: LiveFeed): ReadyLiveFeed | null {
  const { channelId, rtcToken, rtmToken, appRtmUserId, devRtmUserId, uid } =
    liveFeed;
  if (
    !channelId ||
    !rtcToken ||
    !rtmToken ||
    !appRtmUserId ||
    !devRtmUserId ||
    uid == null
  ) {
    return null;
  }
  return { channelId, rtcToken, rtmToken, appRtmUserId, devRtmUserId, uid };
}

export async function buildLiveFeedSession(
  liveFeed: LiveFeed,
  options?: {
    appId?: string;
    fetchImpl?: AgoraFetch;
    proxyServer?: string | null;
  },
): Promise<LiveFeedSession | null> {
  const ready = readyLiveFeed(liveFeed);
  if (!ready) return null;

  const agoraResponse = await chooseAgoraServer(
    {
      appId: options?.appId ?? AGORA_APP_ID,
      token: ready.rtcToken,
      channelName: ready.channelId,
      userId: ready.uid,
      stringUid: ready.appRtmUserId,
      proxyServer: options?.proxyServer,
    },
    options?.fetchImpl,
  );

  return toLiveFeedSession(
    liveFeed,
    agoraResponse,
    options?.appId ?? AGORA_APP_ID,
  );
}

export function toLiveFeedSession(
  liveFeed: LiveFeed,
  agoraResponse: AgoraResponse,
  appId = AGORA_APP_ID,
): LiveFeedSession | null {
  const ready = readyLiveFeed(liveFeed);
  if (!ready) return null;

  const gatewayAddresses = getAgoraGatewayAddresses(agoraResponse);
  const addresses =
    gatewayAddresses.length > 0 ? gatewayAddresses : agoraResponse.addresses;

  return {
    channelId: ready.channelId,
    participantId: ready.appRtmUserId,
    deviceParticipantId: ready.devRtmUserId,
    rtcToken: ready.rtcToken,
    rtmToken: ready.rtmToken,
    uid: ready.uid,
    iceServers: getAgoraIceServers(agoraResponse),
    gatewayAddresses: addresses,
    signalingAppId: appId,
    apResponse: toAgoraApResponse(
      agoraResponse,
      AGORA_RESPONSE_FLAGS.CHOOSE_SERVER,
    ),
  };
}
