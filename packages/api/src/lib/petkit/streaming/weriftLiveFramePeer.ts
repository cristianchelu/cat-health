/**
 * LiveFramePeer backed by werift (WebRTC) + ffmpeg (H.264 → JPEG).
 *
 * Short-lived: createOffer → applyAnswer → waitForJpeg → close.
 * Used for activity-start snapshots; failures fall back to cloud preview.
 */

import {
  RTCPeerConnection,
  useH264,
  type MediaStreamTrack,
  type RTCIceServer,
  type RTCRtpTransceiver,
} from 'werift';

import type { LiveFrameIceServer, LiveFramePeer } from './liveFrameGrab.ts';
import { H264AnnexBCollector } from './h264AnnexB.ts';
import {
  startFfmpegJpegDecoder,
  type FfmpegJpegDecoder,
} from './ffmpegJpeg.ts';

const ICE_GATHER_TIMEOUT_MS = 3_000;
const PLI_INTERVAL_MS = 500;

export interface WeriftLiveFramePeerOptions {
  ffmpegPath?: string;
}

function toWeriftIceServers(servers: LiveFrameIceServer[]): RTCIceServer[] {
  // werift's RTCIceServer takes a single `urls` string; expand array forms.
  return servers.flatMap((server) => {
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
    return urls.map((url) => ({
      urls: url,
      username: server.username,
      credential: server.credential,
    }));
  });
}

async function waitForIceGathering(
  pc: RTCPeerConnection,
  timeoutMs: number,
): Promise<void> {
  if (pc.iceGatheringState === 'complete') {
    return;
  }

  await new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      subscription.unSubscribe();
      resolve();
    };
    const subscription = pc.iceGatheringStateChange.subscribe((state) => {
      if (state === 'complete') {
        finish();
      }
    });
    const timer = setTimeout(finish, timeoutMs);
  });
}

export function createWeriftLiveFramePeer(
  options: WeriftLiveFramePeerOptions = {},
): LiveFramePeer {
  let pc: RTCPeerConnection | null = null;
  let decoder: FfmpegJpegDecoder | null = null;
  let videoTransceiver: RTCRtpTransceiver | null = null;
  let pliTimer: ReturnType<typeof setInterval> | null = null;
  let closed = false;
  let trackAttached = false;

  const stopPli = () => {
    if (pliTimer) {
      clearInterval(pliTimer);
      pliTimer = null;
    }
  };

  const attachTrack = (
    track: MediaStreamTrack,
    transceiver: RTCRtpTransceiver,
  ) => {
    if (closed || trackAttached) return;
    trackAttached = true;

    decoder = startFfmpegJpegDecoder({
      ffmpegPath: options.ffmpegPath,
      timeoutMs: 8_000,
    });

    const collector = new H264AnnexBCollector();
    track.onReceiveRtp.subscribe((rtp) => {
      if (!decoder || closed) return;
      const nal = collector.push(rtp.payload);
      if (nal) {
        decoder.write(nal);
      }
    });

    stopPli();
    pliTimer = setInterval(() => {
      if (track.ssrc == null) return;
      try {
        transceiver.receiver.sendRtcpPLI(track.ssrc);
      } catch {
        // peer may already be closed
      }
    }, PLI_INTERVAL_MS);

    if (track.ssrc != null) {
      try {
        transceiver.receiver.sendRtcpPLI(track.ssrc);
      } catch {
        // ignore
      }
    }
  };

  return {
    async createOffer(iceServers) {
      if (pc) {
        throw new Error('LiveFramePeer already started');
      }

      pc = new RTCPeerConnection({
        iceServers: toWeriftIceServers(iceServers),
        codecs: {
          video: [useH264()],
          audio: [],
        },
      });

      videoTransceiver = pc.addTransceiver('video', { direction: 'recvonly' });
      videoTransceiver.onTrack.subscribe((track) => {
        if (videoTransceiver) {
          attachTrack(track, videoTransceiver);
        }
      });

      pc.onTrack.subscribe((track) => {
        if (track.kind !== 'video' || !videoTransceiver) return;
        attachTrack(track, videoTransceiver);
      });

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitForIceGathering(pc, ICE_GATHER_TIMEOUT_MS);

      const sdp = pc.localDescription?.sdp;
      if (!sdp) {
        throw new Error('Missing local SDP after ICE gather');
      }
      return sdp;
    },

    async applyAnswer(answerSdp) {
      if (!pc) {
        throw new Error('LiveFramePeer has no local offer');
      }
      await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
    },

    async waitForJpeg(timeoutMs) {
      const deadline = Date.now() + timeoutMs;
      while (!decoder && !closed && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
      }

      if (!decoder) {
        return null;
      }

      const remaining = Math.max(250, deadline - Date.now());
      return await Promise.race([
        decoder.jpeg,
        new Promise<null>((resolve) => {
          setTimeout(() => resolve(null), remaining);
        }),
      ]);
    },

    async close() {
      closed = true;
      stopPli();
      decoder?.close();
      decoder = null;
      if (pc) {
        await pc.close().catch(() => undefined);
        pc = null;
      }
      videoTransceiver = null;
    },
  };
}
