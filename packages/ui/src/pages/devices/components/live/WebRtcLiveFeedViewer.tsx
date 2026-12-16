import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { isWebRtcLiveFeedSession, type IceServerDTO } from 'shared';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import {
  getLiveFeedSession,
  signalLiveFeed,
  stopLiveFeed,
} from '@/api/devices';
import './WebRtcLiveFeedViewer.css';

interface WebRtcLiveFeedViewerProps {
  deviceId: number;
  className?: string;
}

type ViewerPhase = 'idle' | 'connecting' | 'live' | 'error';

/** How long a transient 'disconnected' state may last before it is an error. */
const DISCONNECT_GRACE_MS = 5000;

function toRtcIceServers(servers: IceServerDTO[]): RTCIceServer[] {
  return servers.map((server) => ({
    urls: server.urls,
    username: server.username,
    credential: server.credential,
  }));
}

function waitForIceGathering(
  pc: RTCPeerConnection,
  timeoutMs = 3000,
): Promise<void> {
  if (pc.iceGatheringState === 'complete') {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const finish = () => {
      pc.removeEventListener('icegatheringstatechange', onChange);
      clearTimeout(timer);
      resolve();
    };
    const onChange = () => {
      if (pc.iceGatheringState === 'complete') {
        finish();
      }
    };
    const timer = setTimeout(finish, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onChange);
  });
}

function stopMediaStream(stream: MediaStream | null) {
  if (!stream) {
    return;
  }
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

export const WebRtcLiveFeedViewer: React.FC<WebRtcLiveFeedViewerProps> = ({
  deviceId,
  className,
}) => {
  const { t } = useTranslation();
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const peerRef = React.useRef<RTCPeerConnection | null>(null);
  const remoteStreamRef = React.useRef<MediaStream | null>(null);
  const runIdRef = React.useRef(0);
  const abortRef = React.useRef<AbortController | null>(null);
  // True once a start was attempted and not yet torn down on the server (an
  // in-flight create counts: the server may complete it even if we abort the
  // request client-side). Guards against DELETE-ing when the user never
  // pressed Start.
  const startedRef = React.useRef(false);
  // runId of the start attempt that currently owns the device's server
  // session, or null once the user stopped/unmounted. A run that settles
  // stale may only re-issue the teardown DELETE when no newer start is
  // active — the DELETE is device-scoped and would kill the new session.
  const activeStartRef = React.useRef<number | null>(null);

  const [phase, setPhase] = React.useState<ViewerPhase>('idle');
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  // Distinguishes the initial idle state ("press Start") from a stopped one.
  const [everStarted, setEverStarted] = React.useState(false);

  // Grace timer for the transient 'disconnected' WebRTC state.
  const disconnectGraceRef = React.useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const clearDisconnectGrace = () => {
    if (disconnectGraceRef.current != null) {
      clearTimeout(disconnectGraceRef.current);
      disconnectGraceRef.current = null;
    }
  };

  const cleanupLocal = () => {
    clearDisconnectGrace();
    peerRef.current?.close();
    peerRef.current = null;
    stopMediaStream(remoteStreamRef.current);
    remoteStreamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  // Idempotent server-side teardown. Only issues a DELETE when a session was
  // actually started, and clears the flag so it fires at most once per session
  // (avoids double DELETEs / spurious "no such session" logs).
  const stopServerSession = () => {
    if (!startedRef.current) {
      return;
    }
    startedRef.current = false;
    void deleteServerSession();
  };

  // Unconditional fire-and-forget DELETE. Used when a run settles stale and a
  // server session exists (or may exist): the gated teardown above already ran
  // — possibly BEFORE the server finished creating the session — so this
  // re-issue is what actually prevents the orphan. Idempotent
  // server-side; errors are irrelevant here.
  const deleteServerSession = () =>
    stopLiveFeed(deviceId).catch(() => undefined);

  // Unmount-only in practice: the call site keys this component by deviceId,
  // so a device switch remounts rather than re-running this effect.
  React.useEffect(() => {
    return () => {
      runIdRef.current += 1;
      activeStartRef.current = null;
      abortRef.current?.abort();
      cleanupLocal();
      // Eager teardown; no-op when the user never pressed Start. An
      // in-flight create additionally re-issues the DELETE when it settles,
      // in case the server finished creating after this one landed.
      stopServerSession();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceId]);

  const stopSession = () => {
    runIdRef.current += 1;
    activeStartRef.current = null;
    abortRef.current?.abort();
    cleanupLocal();
    setPhase('idle');
    setErrorMessage(null);
    stopServerSession();
  };

  // Teardown for a run that settled after going stale: the eager DELETE from
  // stop/unmount may have raced the server-side create, so re-issue it —
  // unless a newer start is active, in which case that run owns the device's
  // session now (a device-scoped DELETE would tear the new session down) and
  // the old server session was already displaced by the new create.
  const stopStaleRun = () => {
    if (activeStartRef.current == null) {
      void deleteServerSession();
    }
  };

  const startSession = async () => {
    const runId = ++runIdRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    startedRef.current = true;
    activeStartRef.current = runId;
    setEverStarted(true);
    cleanupLocal();
    setPhase('connecting');
    setErrorMessage(null);

    try {
      const session = await getLiveFeedSession(deviceId, controller.signal);
      if (runId !== runIdRef.current) {
        // Run went stale (unmount/stop) after the session was created on the
        // server — the eager DELETE may have raced the create.
        stopStaleRun();
        return;
      }

      if (!isWebRtcLiveFeedSession(session)) {
        setPhase('error');
        setErrorMessage(t('devices.live_feed.unsupported_mode'));
        stopServerSession();
        return;
      }

      const pc = new RTCPeerConnection({
        iceServers: toRtcIceServers(session.ice_servers),
      });
      peerRef.current = pc;

      const failConnection = () => {
        // Invalidate this run first so the self-triggered 'closed' event from
        // cleanupLocal() below bails out of this handler.
        runIdRef.current += 1;
        activeStartRef.current = null;
        cleanupLocal();
        setPhase('error');
        setErrorMessage(t('devices.live_feed.connection_lost'));
        stopServerSession();
      };

      pc.onconnectionstatechange = () => {
        if (runId !== runIdRef.current) {
          return;
        }
        const state = pc.connectionState;
        if (state === 'failed' || state === 'closed') {
          clearDisconnectGrace();
          failConnection();
          return;
        }
        if (state === 'disconnected') {
          // Transient and often self-recovering — only fail if it does not
          // come back within the grace period.
          if (disconnectGraceRef.current == null) {
            disconnectGraceRef.current = setTimeout(() => {
              disconnectGraceRef.current = null;
              if (runId !== runIdRef.current) {
                return;
              }
              failConnection();
            }, DISCONNECT_GRACE_MS);
          }
          return;
        }
        if (state === 'connected') {
          clearDisconnectGrace();
        }
      };

      pc.addTransceiver('video', { direction: 'recvonly' });
      pc.addTransceiver('audio', { direction: 'recvonly' });

      pc.ontrack = (event) => {
        if (runId !== runIdRef.current) {
          return;
        }
        const [stream] = event.streams;
        const remote =
          stream ??
          (() => {
            const fallback = new MediaStream();
            fallback.addTrack(event.track);
            return fallback;
          })();
        remoteStreamRef.current = remote;
        if (videoRef.current) {
          videoRef.current.srcObject = remote;
        }
        setPhase('live');
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitForIceGathering(pc);

      if (runId !== runIdRef.current) {
        stopStaleRun();
        return;
      }

      const localSdp = pc.localDescription?.sdp;
      if (!localSdp) {
        throw new Error('Missing local SDP');
      }

      const { answer_sdp } = await signalLiveFeed(
        deviceId,
        {
          session_id: session.session_id,
          offer_sdp: localSdp,
        },
        controller.signal,
      );

      if (runId !== runIdRef.current) {
        stopStaleRun();
        return;
      }

      await pc.setRemoteDescription({ type: 'answer', sdp: answer_sdp });
    } catch (error) {
      if (runId !== runIdRef.current) {
        // Aborted/settled stale. The GET may still have created a session
        // server-side after the client-side abort, so re-issue the DELETE
        // best-effort; it is a no-op when nothing exists.
        stopStaleRun();
        return;
      }
      // Log the raw error for diagnostics, but never surface it to the user —
      // display a translated message instead.
      console.error('WebRTC live feed failed', error);
      activeStartRef.current = null;
      cleanupLocal();
      setPhase('error');
      setErrorMessage(t('devices.live_feed.error'));
      stopServerSession();
    }
  };

  const isBusy = phase === 'connecting';
  const isLive = phase === 'live' || phase === 'connecting';

  return (
    <div className={cn('webrtc-live-feed-viewer', className)}>
      <div className="webrtc-live-feed-viewer-frame">
        <video
          ref={videoRef}
          className="webrtc-live-feed-viewer-video"
          aria-label={t('devices.live_feed.video_label')}
          autoPlay
          playsInline
          muted
        />
        {phase === 'connecting' ? (
          <div className="webrtc-live-feed-viewer-overlay">
            {t('devices.live_feed.connecting')}
          </div>
        ) : null}
        {phase === 'idle' ? (
          <div className="webrtc-live-feed-viewer-overlay muted">
            {t(
              everStarted
                ? 'devices.live_feed.idle'
                : 'devices.live_feed.idle_initial',
            )}
          </div>
        ) : null}
      </div>

      {errorMessage ? (
        <p className="webrtc-live-feed-viewer-error" role="alert">
          {errorMessage}
        </p>
      ) : null}

      <div className="webrtc-live-feed-viewer-actions">
        {isLive ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void stopSession()}
          >
            {t('devices.live_feed.stop')}
          </Button>
        ) : (
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => void startSession()}
            disabled={isBusy}
          >
            {t('devices.live_feed.start')}
          </Button>
        )}
      </div>
    </div>
  );
};
