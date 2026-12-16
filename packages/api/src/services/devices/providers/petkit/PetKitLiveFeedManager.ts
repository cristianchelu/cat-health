import type {
  LiveFeedSessionDTO,
  LiveFeedSignalRequestDTO,
  LiveFeedSignalResponseDTO,
} from 'shared';
import {
  AgoraRtmSignaling,
  AgoraWebSocketHandler,
  buildLiveFeedSession,
  grabLiveJpeg,
  type AgoraWebSocketHandlerOptions,
  type PetKitCloudDevice,
  type LiveFramePeer,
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
  createLiveFramePeer?: () => LiveFramePeer;
  /** Max distinct-device live-frame grabs running at once. Defaults to 2. */
  maxConcurrentFrameGrabs?: number;
  /** Test seams; production uses the real Agora implementations. */
  buildLiveFeedSession?: typeof buildLiveFeedSession;
  createRtmSignaling?: (appId: string) => LiveFeedSignaling;
  createWebSocketHandler?: (
    options: AgoraWebSocketHandlerOptions,
  ) => LiveFeedWebSocket;
}

/**
 * Owns the Agora/WebRTC live-feed lifecycle for one PetKit account: RTM
 * signaling per device, the opaque session store, WebRTC signal exchange, and
 * the short-lived activity-start frame grab.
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
  private readonly maxConcurrentFrameGrabs: number;
  private readonly inFlightFrameGrabs = new Map<
    number,
    Promise<Buffer | null>
  >();
  private activeFrameGrabs = 0;
  private readonly frameGrabWaiters: Array<() => void> = [];

  constructor(deps: PetKitLiveFeedManagerDeps) {
    this.deps = deps;
    this.maxConcurrentFrameGrabs = deps.maxConcurrentFrameGrabs ?? 2;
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
    request: LiveFeedSignalRequestDTO,
  ): Promise<LiveFeedSignalResponseDTO | null> {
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

  /**
   * Short-lived live JPEG for activity-start snapshots. No-ops unless a
   * `createLiveFramePeer` factory was injected (keeps potato hosts free of
   * WebRTC decode until a real peer is wired). Skips when a UI live session
   * is already open for the device.
   */
  async grabLiveFrame(deviceId: number): Promise<Buffer | null> {
    const createLiveFramePeer = this.deps.createLiveFramePeer;
    if (!createLiveFramePeer) {
      return null;
    }

    const inFlight = this.inFlightFrameGrabs.get(deviceId);
    if (inFlight) {
      return inFlight;
    }

    if (this.liveFeedSessions.getByDeviceId(deviceId)) {
      return null;
    }

    const grab = this.runFrameGrab(deviceId, createLiveFramePeer).finally(
      () => {
        this.inFlightFrameGrabs.delete(deviceId);
      },
    );
    this.inFlightFrameGrabs.set(deviceId, grab);
    return grab;
  }

  private async runFrameGrab(
    deviceId: number,
    createLiveFramePeer: () => LiveFramePeer,
  ): Promise<Buffer | null> {
    await this.acquireFrameGrabSlot();
    try {
      return await grabLiveJpeg({
        openSession: async () => {
          const dto = await this.getLiveFeedSession(deviceId);
          if (!dto || dto.mode !== 'webrtc') {
            return null;
          }

          return {
            sessionId: dto.session_id,
            iceServers: dto.ice_servers,
            exchangeSignal: async (offerSdp) => {
              const answer = await this.exchangeLiveFeedSignal(deviceId, {
                session_id: dto.session_id,
                offer_sdp: offerSdp,
              });
              return answer?.answer_sdp ?? null;
            },
            stop: async () => {
              await this.stopLiveFeed(deviceId);
            },
          };
        },
        createPeer: createLiveFramePeer,
      });
    } finally {
      this.releaseFrameGrabSlot();
    }
  }

  private async acquireFrameGrabSlot(): Promise<void> {
    if (this.activeFrameGrabs < this.maxConcurrentFrameGrabs) {
      this.activeFrameGrabs += 1;
      return;
    }
    await new Promise<void>((resolve) => {
      this.frameGrabWaiters.push(resolve);
    });
  }

  private releaseFrameGrabSlot(): void {
    const next = this.frameGrabWaiters.shift();
    if (next) {
      // Hand the slot to the next waiter; the active count stays the same.
      next();
      return;
    }
    this.activeFrameGrabs -= 1;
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
