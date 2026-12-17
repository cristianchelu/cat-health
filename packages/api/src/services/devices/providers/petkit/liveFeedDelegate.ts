import type {
  LiveFeedSessionDTO,
  PostLiveFeedSignalBodyDTO,
  PostLiveFeedSignalResponseDTO,
} from 'shared';
import type { LiveFeedSession } from '../../../../lib/petkit/index.ts';

export interface PetKitLiveFeedDelegate {
  getLiveFeedSession(deviceId: number): Promise<LiveFeedSessionDTO | null>;
  stopLiveFeed(deviceId: number): Promise<void>;
  exchangeLiveFeedSignal(
    deviceId: number,
    request: PostLiveFeedSignalBodyDTO,
  ): Promise<PostLiveFeedSignalResponseDTO | null>;
}

export function toWebRtcLiveFeedSessionDto(
  sessionId: string,
  session: LiveFeedSession,
): LiveFeedSessionDTO {
  return {
    mode: 'webrtc',
    session_id: sessionId,
    ice_servers: session.iceServers.map((server) => ({
      urls: server.urls,
      username: server.username,
      credential: server.credential,
    })),
  };
}
