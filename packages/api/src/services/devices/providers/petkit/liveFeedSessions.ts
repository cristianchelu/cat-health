import { randomUUID } from 'node:crypto';

import type {
  AgoraRtmSignaling,
  AgoraWebSocketHandler,
  LiveFeed,
  LiveFeedSession,
} from '../../../../lib/petkit/index.ts';

/** The part of Agora's RTM signaling a live session drives. */
export type LiveFeedSignaling = Pick<
  AgoraRtmSignaling,
  'startLive' | 'stopLive' | 'updateTokens'
>;

/** The part of the edge WebSocket a live session drives. */
export type LiveFeedWebSocket = Pick<
  AgoraWebSocketHandler,
  'connectAndJoin' | 'disconnect'
>;

export interface PetKitStoredLiveFeedSession {
  deviceId: number;
  sessionId: string;
  liveFeed: LiveFeed;
  session: LiveFeedSession;
  signaling: LiveFeedSignaling;
  webSocket?: LiveFeedWebSocket;
}

export class PetKitLiveFeedSessionStore {
  private readonly bySessionId = new Map<string, PetKitStoredLiveFeedSession>();
  private readonly sessionIdByDeviceId = new Map<number, string>();

  store(entry: Omit<PetKitStoredLiveFeedSession, 'sessionId'>): string {
    const existingSessionId = this.sessionIdByDeviceId.get(entry.deviceId);
    if (existingSessionId) {
      const evicted = this.bySessionId.get(existingSessionId);
      this.bySessionId.delete(existingSessionId);
      if (evicted) {
        this.disposeEvicted(evicted, entry);
      }
    }

    const sessionId = randomUUID();
    const stored: PetKitStoredLiveFeedSession = {
      ...entry,
      sessionId,
    };

    this.bySessionId.set(sessionId, stored);
    this.sessionIdByDeviceId.set(entry.deviceId, sessionId);
    return sessionId;
  }

  /**
   * A displaced session's resources have no owner once it leaves the store, so
   * release them here — but never resources the replacement entry still shares
   * (a same-device restart reuses the device's RTM signaling instance).
   */
  private disposeEvicted(
    evicted: PetKitStoredLiveFeedSession,
    replacement: Omit<PetKitStoredLiveFeedSession, 'sessionId'>,
  ): void {
    if (evicted.webSocket && evicted.webSocket !== replacement.webSocket) {
      void evicted.webSocket.disconnect().catch(() => {});
    }
    if (evicted.signaling !== replacement.signaling) {
      void evicted.signaling.stopLive().catch(() => {});
    }
  }

  get(sessionId: string): PetKitStoredLiveFeedSession | undefined {
    return this.bySessionId.get(sessionId);
  }

  getByDeviceId(deviceId: number): PetKitStoredLiveFeedSession | undefined {
    const sessionId = this.sessionIdByDeviceId.get(deviceId);
    if (!sessionId) return undefined;
    return this.bySessionId.get(sessionId);
  }

  getAll(): PetKitStoredLiveFeedSession[] {
    return [...this.bySessionId.values()];
  }

  deleteByDeviceId(deviceId: number): PetKitStoredLiveFeedSession | undefined {
    const sessionId = this.sessionIdByDeviceId.get(deviceId);
    if (!sessionId) return undefined;

    const stored = this.bySessionId.get(sessionId);
    this.bySessionId.delete(sessionId);
    this.sessionIdByDeviceId.delete(deviceId);
    return stored;
  }

  clear(): void {
    this.bySessionId.clear();
    this.sessionIdByDeviceId.clear();
  }
}
