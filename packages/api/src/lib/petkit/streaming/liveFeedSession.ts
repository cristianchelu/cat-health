// Builds a provider-neutral live feed session from PetKit + Agora data.

import type { LiveFeed } from '../types/liveFeed.ts';
import { AGORA_APP_ID, AGORA_RESPONSE_FLAGS } from './constants.ts';
import {
  chooseAgoraServer,
  getAgoraGatewayAddresses,
  getAgoraIceServers,
  type AgoraEdgeAddress,
  type AgoraFetch,
  type AgoraResponse,
} from './agoraApi.ts';

export interface LiveFeedSession {
  channelId: string;
  participantId: string;
  deviceParticipantId: string;
  rtcToken: string;
  rtmToken: string;
  uid: number;
  iceServers: Array<{
    urls: string | string[];
    username?: string;
    credential?: string;
  }>;
  gatewayAddresses: AgoraEdgeAddress[];
  signalingAppId: string;
  apResponse: Record<string, unknown>;
}

export async function buildLiveFeedSession(
  liveFeed: LiveFeed,
  options?: {
    appId?: string;
    fetchImpl?: AgoraFetch;
    proxyServer?: string | null;
  },
): Promise<LiveFeedSession | null> {
  if (
    !liveFeed.channelId ||
    !liveFeed.rtcToken ||
    !liveFeed.rtmToken ||
    !liveFeed.appRtmUserId ||
    !liveFeed.devRtmUserId ||
    liveFeed.uid == null
  ) {
    return null;
  }

  const agoraResponse = await chooseAgoraServer(
    {
      appId: options?.appId ?? AGORA_APP_ID,
      token: liveFeed.rtcToken,
      channelName: liveFeed.channelId,
      userId: liveFeed.uid,
      stringUid: liveFeed.appRtmUserId,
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
  if (
    !liveFeed.channelId ||
    !liveFeed.rtcToken ||
    !liveFeed.rtmToken ||
    !liveFeed.appRtmUserId ||
    !liveFeed.devRtmUserId ||
    liveFeed.uid == null
  ) {
    return null;
  }

  const gateway = agoraResponse.responses.get(
    AGORA_RESPONSE_FLAGS.CHOOSE_SERVER,
  );
  const apResponse = gateway
    ? {
        code: gateway.code,
        server_ts: agoraResponse.serverTs,
        uid: gateway.uid,
        cid: gateway.cid,
        cname: gateway.cname,
        detail: gateway.detail,
        flag: gateway.flag,
        opid: agoraResponse.opid,
        cert: gateway.ticket,
        ticket: gateway.ticket,
      }
    : {
        code: agoraResponse.code,
        server_ts: agoraResponse.serverTs,
        uid: agoraResponse.uid,
        cid: agoraResponse.cid,
        cname: agoraResponse.cname,
        detail: agoraResponse.detail,
        flag: agoraResponse.flag,
        opid: agoraResponse.opid,
        cert: agoraResponse.ticket,
        ticket: agoraResponse.ticket,
      };

  const gatewayAddresses = getAgoraGatewayAddresses(agoraResponse);
  const addresses =
    gatewayAddresses.length > 0 ? gatewayAddresses : agoraResponse.addresses;

  return {
    channelId: liveFeed.channelId,
    participantId: liveFeed.appRtmUserId,
    deviceParticipantId: liveFeed.devRtmUserId,
    rtcToken: liveFeed.rtcToken,
    rtmToken: liveFeed.rtmToken,
    uid: liveFeed.uid,
    iceServers: getAgoraIceServers(agoraResponse),
    gatewayAddresses: addresses,
    signalingAppId: appId,
    apResponse,
  };
}
