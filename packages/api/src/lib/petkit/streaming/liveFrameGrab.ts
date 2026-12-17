/**
 * Orchestrates a short-lived live session to obtain a single JPEG frame.
 *
 * The lib stays transport-agnostic: callers inject session open/signal/stop and
 * a WebRTC peer that can produce JPEG bytes. Production may use werift+ffmpeg
 * or go2rtc later; tests inject mocks.
 */

export interface LiveFrameIceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface LiveFrameSessionHandle {
  sessionId: string;
  iceServers: LiveFrameIceServer[];
  exchangeSignal: (offerSdp: string) => Promise<string | null>;
  stop: () => Promise<void>;
}

export interface LiveFramePeer {
  createOffer(iceServers: LiveFrameIceServer[]): Promise<string>;
  applyAnswer(answerSdp: string): Promise<void>;
  waitForJpeg(timeoutMs: number): Promise<Buffer | null>;
  close(): Promise<void>;
}

export interface GrabLiveJpegOptions {
  openSession: () => Promise<LiveFrameSessionHandle | null>;
  createPeer: () => LiveFramePeer;
  timeoutMs?: number;
}

/**
 * Open a live session, complete WebRTC signaling, wait for one JPEG, then stop.
 * Returns null on any failure (caller falls back to cloud preview).
 */
export async function grabLiveJpeg(
  options: GrabLiveJpegOptions,
): Promise<Buffer | null> {
  const timeoutMs = options.timeoutMs ?? 8_000;
  const session = await options.openSession();
  if (!session) {
    return null;
  }

  const peer = options.createPeer();
  try {
    const offerSdp = await peer.createOffer(session.iceServers);
    const answerSdp = await session.exchangeSignal(offerSdp);
    if (!answerSdp) {
      return null;
    }

    await peer.applyAnswer(answerSdp);
    return await peer.waitForJpeg(timeoutMs);
  } catch {
    return null;
  } finally {
    await peer.close().catch(() => undefined);
    await session.stop().catch(() => undefined);
  }
}
