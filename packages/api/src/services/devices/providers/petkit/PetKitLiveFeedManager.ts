import type {
  LiveFeedSessionDTO,
  PostLiveFeedSignalBodyDTO,
  PostLiveFeedSignalResponseDTO,
} from 'shared';
import {
  AgoraRtmSignaling,
  AgoraWebSocketHandler,
  buildLiveFeedSession,
  type AgoraWebSocketHandlerOptions,
  type PetKitCloudDevice,
  type PetKitClient,
} from '../../../../lib/petkit/index.ts';
import {
  PetKitLiveFeedSessionStore,
  type LiveFeedSignaling,
  type LiveFeedWebSocket,
} from './liveFeedSessions.ts';
import {
  toWebRtcLiveFeedSessionDto,
  type PetKitLiveFeedDelegate,
} from './liveFeedDelegate.ts';

export interface PetKitLiveFeedManagerDeps {
  getClient: () => Promise<Pick<PetKitClient, 'getLiveFeed'>>;
  getCloudDevice: (deviceId: number) => PetKitCloudDevice | undefined;
  /** Test seams; production uses the real Agora implementations. */
  buildLiveFeedSession?: typeof buildLiveFeedSession;
  createRtmSignaling?: (appId: string) => LiveFeedSignaling;
  createWebSocketHandler?: (
    options: AgoraWebSocketHandlerOptions,
  ) => LiveFeedWebSocket;
}

/**
 * Owns the Agora/WebRTC live-feed lifecycle for one PetKit account: RTM
 * signaling per device, the opaque session store and WebRTC signal exchange.
 */
export class PetKitLiveFeedManager implements PetKitLiveFeedDelegate {
  private readonly rtmSignaling = new Map<number, LiveFeedSignaling>();
  private readonly liveFeedSessions = new PetKitLiveFeedSessionStore();
  private readonly deps: PetKitLiveFeedManagerDeps;
  private readonly buildSession: typeof buildLiveFeedSession;
  private readonly createRtmSignaling: (appId: string) => LiveFeedSignaling;
  private readonly createWebSocketHandler: (
    options: AgoraWebSocketHandlerOptions,
  ) => LiveFeedWebSocket;

  constructor(deps: PetKitLiveFeedManagerDeps) {
    this.deps = deps;
    this.buildSession = deps.buildLiveFeedSession ?? buildLiveFeedSession;
    this.createRtmSignaling =
      deps.createRtmSignaling ?? ((appId) => new AgoraRtmSignaling(appId));
    this.createWebSocketHandler =
      deps.createWebSocketHandler ??
      ((options) => new AgoraWebSocketHandler(options));
  }

  async getLiveFeedSession(
    deviceId: number,
  ): Promise<LiveFeedSessionDTO | null> {
    const client = await this.deps.getClient();
    const cloudDevice = this.deps.getCloudDevice(deviceId);
    if (!cloudDevice) return null;

    const liveFeed = await client.getLiveFeed(cloudDevice);
    if (!liveFeed) return null;

    const session = await this.buildSession(liveFeed);
    if (!session) return null;

    let signaling = this.rtmSignaling.get(deviceId);
    if (!signaling) {
      signaling = this.createRtmSignaling(session.signalingAppId);
      this.rtmSignaling.set(deviceId, signaling);
    } else {
      signaling.updateTokens(liveFeed);
    }

    const started = await signaling.startLive(liveFeed);
    if (!started) {
      return null;
    }

    const sessionId = this.liveFeedSessions.store({
      deviceId,
      liveFeed,
      session,
      signaling,
    });

    return toWebRtcLiveFeedSessionDto(sessionId, session);
  }

  async stopLiveFeed(deviceId: number): Promise<void> {
    const stored = this.liveFeedSessions.deleteByDeviceId(deviceId);
    if (stored) {
      await stored.webSocket?.disconnect().catch(() => {});
      await stored.signaling.stopLive();
      this.rtmSignaling.delete(deviceId);
      return;
    }

    const signaling = this.rtmSignaling.get(deviceId);
    if (!signaling) return;

    await signaling.stopLive();
    this.rtmSignaling.delete(deviceId);
  }

  async exchangeLiveFeedSignal(
    deviceId: number,
    request: PostLiveFeedSignalBodyDTO,
  ): Promise<PostLiveFeedSignalResponseDTO | null> {
    const stored = this.liveFeedSessions.get(request.session_id);
    if (!stored || stored.deviceId !== deviceId) {
      return null;
    }

    if (stored.webSocket) {
      await stored.webSocket.disconnect().catch(() => {});
      stored.webSocket = undefined;
    }

    const handler = this.createWebSocketHandler({
      onConnectionLost: () => {
        // Only tear down if this handler still owns the session — a stale
        // handler's late loss event must not kill a re-signaled session.
        const current = this.liveFeedSessions.getByDeviceId(deviceId);
        if (current?.webSocket !== handler) return;
        void this.stopLiveFeed(deviceId);
      },
    });
    const answerSdp = await handler.connectAndJoin({
      liveFeed: stored.liveFeed,
      offerSdp: request.offer_sdp,
      sessionId: stored.sessionId,
      appId: stored.session.signalingAppId,
      apResponse: stored.session.apResponse,
      gatewayAddresses: stored.session.gatewayAddresses,
    });

    if (!answerSdp) {
      await handler.disconnect().catch(() => {});
      return null;
    }

    stored.webSocket = handler;
    return { answer_sdp: answerSdp };
  }

  async shutdown(): Promise<void> {
    for (const signaling of this.rtmSignaling.values()) {
      await signaling.stopLive().catch(() => {});
    }
    for (const stored of this.liveFeedSessions.getAll()) {
      await stored.webSocket?.disconnect().catch(() => {});
    }
    this.rtmSignaling.clear();
    this.liveFeedSessions.clear();
  }
}
