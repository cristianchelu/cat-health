// Ported from homeassistant_petkit/agora_websocket.py

import { randomBytes } from 'node:crypto';

import { isRecord } from 'shared';

import { requireShape, type ResponseCheck } from '../../responseShape.ts';
import type { AgoraEdgeAddress } from './agoraApi.ts';
import {
  AddVideoStreamMessageCheck,
  AnswerMessageCheck,
  JoinSuccessMessageCheck,
  SocketMessageCheck,
  UserOnlineMessageCheck,
  type AgoraCandidate,
  type AgoraCodec,
  type AgoraExtension,
  type AgoraOrtc,
  type AgoraRtpCapabilities,
} from './agoraSchemas.ts';
import {
  parseOfferSdpInfo,
  parseOfferToOrtc,
  type OfferSdpInfo,
  type ParsedSdpMedia,
} from './agoraSdp.ts';
import type { LiveFeed } from '../types/liveFeed.ts';

export interface AgoraWebSocketLike {
  send(data: string): void;
  close(): void;
  addEventListener(
    type: 'message' | 'close' | 'error' | 'open',
    listener: (event: MessageEvent | Event) => void,
  ): void;
  removeEventListener(
    type: 'message' | 'close' | 'error' | 'open',
    listener: (event: MessageEvent | Event) => void,
  ): void;
}

export type AgoraWebSocketConnect = (
  url: string,
) => Promise<AgoraWebSocketLike>;

export interface AgoraWebSocketHandlerOptions {
  connect?: AgoraWebSocketConnect;
  preferInstantVideo?: boolean;
  subscribeRetryDelayMs?: number;
  subscribeRetryAttempts?: number;
  declareRemoteVideoSsrc?: boolean;
  disableAudioAnswer?: boolean;
  onConnectionLost?: () => void;
  joinTimeoutMs?: number;
  connectTimeoutMs?: number;
}

type VideoStreamInfo = {
  ssrcId?: number;
  rtxSsrcId?: number;
  cname?: string;
};

/** How socket messages are named in shape errors. */
const SOCKET_MESSAGE = 'Agora edge socket message';

/** A message's JSON, or undefined for a frame that is not JSON text. */
function readAgoraMessage(event: MessageEvent | Event): unknown {
  const data = 'data' in event ? event.data : undefined;
  if (typeof data !== 'string') return undefined;
  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
}

/** A message's `_message` as `check` types it, or a `ResponseShapeError`. */
function messageBody<T>(check: ResponseCheck<T>, message: unknown): T {
  return requireShape(check, message ?? {}, SOCKET_MESSAGE, '/_message');
}

async function defaultConnect(url: string): Promise<AgoraWebSocketLike> {
  const socket = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    const onOpen = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error(`Failed to open Agora WebSocket: ${url}`));
    };
    const cleanup = () => {
      socket.removeEventListener('open', onOpen);
      socket.removeEventListener('error', onError);
    };
    socket.addEventListener('open', onOpen);
    socket.addEventListener('error', onError);
  });
  return socket;
}

function tokenHex(bytes: number): string {
  return randomBytes(bytes).toString('hex');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class AgoraWebSocketHandler {
  private websocket: AgoraWebSocketLike | null = null;
  private connectionState: 'DISCONNECTED' | 'CONNECTED' = 'DISCONNECTED';
  private readonly connectImpl: AgoraWebSocketConnect;
  private readonly preferInstantVideo: boolean;
  private readonly subscribeRetryDelayMs: number;
  private readonly subscribeRetryAttempts: number;
  private readonly declareRemoteVideoSsrc: boolean;
  private readonly disableAudioAnswer: boolean;
  private readonly joinTimeoutMs: number;
  private readonly connectTimeoutMs: number;
  private onConnectionLost: (() => void) | null;

  private readonly onlineUsers = new Set<number>();
  private readonly videoStreams = new Map<number, VideoStreamInfo>();
  private readonly subscribedVideoStreams = new Set<string>();

  private messageLoopAbort: AbortController | null = null;
  private pingLoopAbort: AbortController | null = null;
  private subscribeRetryAbort: AbortController | null = null;

  private answerSdp: string | null = null;
  private pendingAnswerOrtc: AgoraOrtc | null = null;
  private pendingOfferInfo: OfferSdpInfo | null = null;
  private rtcToken: string | null = null;

  constructor(options: AgoraWebSocketHandlerOptions = {}) {
    this.connectImpl = options.connect ?? defaultConnect;
    this.preferInstantVideo = options.preferInstantVideo ?? false;
    this.subscribeRetryDelayMs = options.subscribeRetryDelayMs ?? 0;
    this.subscribeRetryAttempts = options.subscribeRetryAttempts ?? 0;
    this.declareRemoteVideoSsrc = options.declareRemoteVideoSsrc ?? false;
    this.disableAudioAnswer = options.disableAudioAnswer ?? false;
    this.joinTimeoutMs = options.joinTimeoutMs ?? 15_000;
    this.connectTimeoutMs = options.connectTimeoutMs ?? 10_000;
    this.onConnectionLost = options.onConnectionLost ?? null;
  }

  get isConnected(): boolean {
    return this.connectionState === 'CONNECTED';
  }

  async connectAndJoin(options: {
    liveFeed: LiveFeed;
    offerSdp: string;
    sessionId: string;
    appId: string;
    apResponse: Record<string, unknown>;
    gatewayAddresses: AgoraEdgeAddress[];
  }): Promise<string | null> {
    this.rtcToken = options.liveFeed.rtcToken;

    const offerInfo = parseOfferSdpInfo(options.offerSdp);
    if (!offerInfo) return null;

    const ortcInfo = parseOfferToOrtc(options.offerSdp);
    if (!ortcInfo) return null;

    const gateways =
      options.gatewayAddresses.length > 0 ? options.gatewayAddresses : [];
    if (gateways.length === 0) return null;

    for (const gateway of gateways) {
      const edgeIpDashed = gateway.ip.replaceAll('.', '-');
      const wsUrl = `wss://${edgeIpDashed}.edge.agora.io:${gateway.port}`;

      const connectPromise = this.connectImpl(wsUrl);
      let connectSettled = false;
      try {
        const websocket = await Promise.race([
          connectPromise,
          sleep(this.connectTimeoutMs).then(() => {
            throw new Error(`WebSocket connection timeout for ${wsUrl}`);
          }),
        ]);
        connectSettled = true;

        this.websocket = websocket;
        this.connectionState = 'CONNECTED';

        const joinMessage = this.createJoinMessage({
          liveFeed: options.liveFeed,
          sessionId: options.sessionId,
          appId: options.appId,
          ortcInfo,
          apResponse: options.apResponse,
        });
        websocket.send(JSON.stringify(joinMessage));

        const answerSdp = await this.waitForJoinResponse(
          websocket,
          offerInfo,
          options.gatewayAddresses,
        );

        if (answerSdp) {
          this.startBackgroundLoops(websocket);
          return answerSdp;
        }

        websocket.close();
        this.websocket = null;
      } catch {
        if (!connectSettled) {
          // The timeout won the race; if the still-connecting socket ever
          // opens it has no owner, so close it on arrival.
          void connectPromise.then((ws) => ws.close()).catch(() => {});
        }
        await this.disconnect();
      }
    }

    this.connectionState = 'DISCONNECTED';
    return null;
  }

  async disconnect(): Promise<void> {
    this.messageLoopAbort?.abort();
    this.pingLoopAbort?.abort();
    this.subscribeRetryAbort?.abort();
    this.messageLoopAbort = null;
    this.pingLoopAbort = null;
    this.subscribeRetryAbort = null;

    if (this.websocket) {
      try {
        this.websocket.close();
      } catch {
        // ignore close errors
      }
      this.websocket = null;
    }

    this.answerSdp = null;
    this.pendingAnswerOrtc = null;
    this.pendingOfferInfo = null;
    this.connectionState = 'DISCONNECTED';
    this.videoStreams.clear();
    this.subscribedVideoStreams.clear();
  }

  private startBackgroundLoops(websocket: AgoraWebSocketLike): void {
    this.messageLoopAbort = new AbortController();
    this.pingLoopAbort = new AbortController();
    void this.messageLoop(websocket, this.messageLoopAbort.signal);
    void this.pingLoop(this.pingLoopAbort.signal);

    if (this.subscribeRetryAttempts > 0) {
      this.subscribeRetryAbort = new AbortController();
      void this.subscribeRetryLoop(this.subscribeRetryAbort.signal);
    }
  }

  private async waitForJoinResponse(
    websocket: AgoraWebSocketLike,
    offerInfo: OfferSdpInfo,
    gatewayAddresses: AgoraEdgeAddress[],
  ): Promise<string | null> {
    return new Promise<string | null>((resolve) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (settled) return;
        if (this.pendingAnswerOrtc != null && this.pendingOfferInfo != null) {
          const answer = this.finalizePendingAnswer();
          settle(answer);
          return;
        }
        settle(null);
      }, this.joinTimeoutMs);

      const onMessage = (event: MessageEvent | Event) => {
        const response = readAgoraMessage(event);
        if (response === undefined) return;
        // A message this code cannot follow is dropped rather than let reject
        // inside an event listener.
        void this.handleJoinMessage(
          response,
          offerInfo,
          gatewayAddresses,
          settle,
        ).catch(() => {});
      };

      const settle = (value: string | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        websocket.removeEventListener('message', onMessage);
        resolve(value);
      };

      websocket.addEventListener('message', onMessage);
    });
  }

  private async handleJoinMessage(
    raw: unknown,
    offerInfo: OfferSdpInfo,
    gatewayAddresses: AgoraEdgeAddress[],
    settle: (value: string | null) => void,
  ): Promise<void> {
    const response = requireShape(SocketMessageCheck, raw, SOCKET_MESSAGE);
    const messageType = response._type;
    if (messageType === 'answer') {
      const answer = this.handleAnswer(response._message);
      if (answer) settle(answer);
      return;
    }
    if (messageType === 'on_add_video_stream') {
      const answer = await this.handleAddVideoStream(response._message);
      if (answer) settle(answer);
      return;
    }
    if (messageType === 'error') {
      return;
    }
    if (messageType === 'on_user_online') {
      this.handleUserOnline(response._message);
      return;
    }
    if (messageType === 'on_p2p_lost') {
      void this.disconnect();
      this.fireConnectionLost();
      settle(null);
      return;
    }

    if (response._result === 'success') {
      const answer = await this.handleJoinSuccess(
        response._message,
        offerInfo,
        gatewayAddresses,
      );
      if (answer) settle(answer);
    }
  }

  private async messageLoop(
    websocket: AgoraWebSocketLike,
    signal: AbortSignal,
  ): Promise<void> {
    const onMessage = (event: MessageEvent | Event) => {
      if (signal.aborted) return;
      const response = readAgoraMessage(event);
      if (response === undefined) return;
      // A message this code cannot follow is dropped rather than let reject
      // inside an event listener.
      void this.handleSessionMessage(response).catch(() => {});
    };

    const onClose = () => {
      this.connectionState = 'DISCONNECTED';
      this.fireConnectionLost();
    };

    websocket.addEventListener('message', onMessage);
    websocket.addEventListener('close', onClose);
    signal.addEventListener('abort', () => {
      websocket.removeEventListener('message', onMessage);
      websocket.removeEventListener('close', onClose);
    });
  }

  private async handleSessionMessage(raw: unknown): Promise<void> {
    const response = requireShape(SocketMessageCheck, raw, SOCKET_MESSAGE);
    const messageType = response._type;
    if (messageType === 'on_add_video_stream') {
      await this.handleAddVideoStream(response._message);
    } else if (messageType === 'on_user_online') {
      this.handleUserOnline(response._message);
    } else if (messageType === 'on_p2p_lost') {
      void this.disconnect();
      this.fireConnectionLost();
    } else if (messageType === 'on_token_privilege_will_expire') {
      await this.sendRenewToken();
    }
  }

  private async pingLoop(signal: AbortSignal): Promise<void> {
    while (
      !signal.aborted &&
      this.websocket &&
      this.connectionState === 'CONNECTED'
    ) {
      await sleep(3000);
      if (signal.aborted || !this.websocket) break;
      try {
        this.websocket.send(
          JSON.stringify({
            _id: tokenHex(3),
            _type: 'ping',
          }),
        );
      } catch {
        break;
      }
    }
  }

  private async sendRenewToken(): Promise<void> {
    if (!this.websocket || !this.rtcToken) return;
    this.websocket.send(
      JSON.stringify({
        _id: tokenHex(3),
        _type: 'renew_token',
        _message: { token: this.rtcToken },
      }),
    );
  }

  private async handleJoinSuccess(
    message: unknown,
    offerInfo: OfferSdpInfo,
    gatewayAddresses: AgoraEdgeAddress[],
  ): Promise<string | null> {
    const { ortc } = messageBody(JoinSuccessMessageCheck, message);
    if (!ortc) return null;

    await this.sendSetClientRole('host', 0);
    await this.registerExistingVideoStreams(message);

    const dtlsParameters = ortc.dtlsParameters ?? {};
    const fingerprints = [...(dtlsParameters.fingerprints ?? [])];

    const seen = new Set(
      fingerprints
        .map((item) => item.fingerprint.toLowerCase())
        .filter(Boolean),
    );

    for (const address of gatewayAddresses) {
      if (!address.fingerprint) continue;

      let fingerprintAlgorithm = 'sha-256';
      let fingerprintValue = address.fingerprint;
      const [algorithm, value, extra] = fingerprintValue.split(/\s+/);
      if (algorithm && value && extra === undefined) {
        fingerprintAlgorithm = algorithm;
        fingerprintValue = value;
      }

      if (seen.has(fingerprintValue.toLowerCase())) continue;
      fingerprints.push({
        hashFunction: fingerprintAlgorithm,
        fingerprint: fingerprintValue,
      });
      seen.add(fingerprintValue.toLowerCase());
    }

    this.pendingAnswerOrtc = {
      ...ortc,
      dtlsParameters: { ...dtlsParameters, fingerprints },
    };
    this.pendingOfferInfo = offerInfo;

    if (
      this.declareRemoteVideoSsrc &&
      ![...this.videoStreams.values()].some(
        (stream) => typeof stream.ssrcId === 'number',
      )
    ) {
      return null;
    }

    return this.finalizePendingAnswer();
  }

  private handleAnswer(message: unknown): string | null {
    const { sdp } = messageBody(AnswerMessageCheck, message);
    if (!sdp) return null;
    this.answerSdp = sdp;
    return sdp;
  }

  private handleUserOnline(message: unknown): void {
    const { uid } = messageBody(UserOnlineMessageCheck, message);
    this.onlineUsers.add(uid);
  }

  private async handleAddVideoStream(message: unknown): Promise<string | null> {
    const { uid, video, ssrcId, rtxSsrcId, cname } = messageBody(
      AddVideoStreamMessageCheck,
      message,
    );
    if (!video) return null;

    this.videoStreams.set(uid, {
      ssrcId: ssrcId ?? undefined,
      rtxSsrcId: rtxSsrcId ?? undefined,
      cname: cname ?? undefined,
    });

    if (ssrcId != null) {
      await this.subscribeVideoStream(uid, ssrcId);
      if (this.pendingAnswerOrtc != null && this.pendingOfferInfo != null) {
        return this.finalizePendingAnswer();
      }
    }

    return null;
  }

  private finalizePendingAnswer(): string | null {
    if (this.pendingAnswerOrtc == null || this.pendingOfferInfo == null) {
      return this.answerSdp;
    }

    const answerSdp = this.generateAnswerSdp(
      this.pendingAnswerOrtc,
      this.pendingOfferInfo,
    );
    if (answerSdp) {
      this.answerSdp = answerSdp;
      this.pendingAnswerOrtc = null;
      this.pendingOfferInfo = null;
      return answerSdp;
    }
    return null;
  }

  private async sendSetClientRole(role: string, level: number): Promise<void> {
    if (!this.websocket) return;
    this.websocket.send(
      JSON.stringify({
        _id: tokenHex(3),
        _type: 'set_client_role',
        _message: {
          role,
          level,
          client_ts: Date.now(),
        },
      }),
    );
  }

  private async sendSubscribe(options: {
    streamId: number;
    ssrcId: number;
    codec?: string;
  }): Promise<void> {
    if (!this.websocket) return;
    this.websocket.send(
      JSON.stringify({
        _id: tokenHex(3),
        _type: 'subscribe',
        _message: {
          stream_id: options.streamId,
          stream_type: 'video',
          mode: 'live',
          codec: options.codec ?? 'h264',
          p2p_id: 1,
          twcc: true,
          rtx: true,
          extend: '',
          ssrcId: options.ssrcId,
        },
      }),
    );
    this.subscribedVideoStreams.add(`${options.streamId}:${options.ssrcId}`);
  }

  private async subscribeVideoStream(
    uid: number,
    ssrcId: number,
  ): Promise<void> {
    const key = `${uid}:${ssrcId}`;
    if (this.subscribedVideoStreams.has(key)) return;
    await this.sendSubscribe({ streamId: uid, ssrcId, codec: 'h264' });
  }

  private async registerExistingVideoStreams(payload: unknown): Promise<void> {
    for (const [uid, ssrcId] of findExistingVideoStreams(payload)) {
      this.videoStreams.set(uid, {
        ...(this.videoStreams.get(uid) ?? {}),
        ssrcId,
      });
      await this.subscribeVideoStream(uid, ssrcId);
    }
  }

  private async subscribeRetryLoop(signal: AbortSignal): Promise<void> {
    for (let attempt = 0; attempt < this.subscribeRetryAttempts; attempt++) {
      await sleep(this.subscribeRetryDelayMs);
      if (
        signal.aborted ||
        !this.websocket ||
        this.connectionState !== 'CONNECTED'
      ) {
        return;
      }

      for (const [uid, data] of this.videoStreams) {
        if (typeof data.ssrcId === 'number') {
          await this.sendSubscribe({
            streamId: uid,
            ssrcId: data.ssrcId,
            codec: 'h264',
          });
        }
      }
    }
  }

  private createJoinMessage(options: {
    liveFeed: LiveFeed;
    sessionId: string;
    appId: string;
    ortcInfo: Record<string, unknown>;
    apResponse: Record<string, unknown>;
  }): Record<string, unknown> {
    const processId = `process-${tokenHex(4)}-${tokenHex(2)}-${tokenHex(2)}-${tokenHex(2)}-${tokenHex(6)}`;

    return {
      _id: tokenHex(3),
      _type: 'join_v3',
      _message: {
        p2p_id: 1,
        session_id: options.sessionId,
        app_id: options.appId,
        channel_key: options.liveFeed.rtcToken,
        channel_name: options.liveFeed.channelId,
        sdk_version: '4.24.0',
        browser:
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
        process_id: processId,
        mode: 'live',
        codec: 'h264',
        role: 'host',
        has_changed_gateway: false,
        ap_response: options.apResponse,
        extend: '',
        details: {},
        features: { rejoin: true },
        attributes: {
          userAttributes: {
            enableAudioMetadata: false,
            enableAudioPts: false,
            enablePublishedUserList: true,
            maxSubscription: 50,
            enableUserLicenseCheck: true,
            enableRTX: true,
            enableInstantVideo: this.preferInstantVideo,
            enableDataStream2: false,
            enableAutFeedback: true,
            enableUserAutoRebalanceCheck: true,
            enableXR: true,
            enableLossbasedBwe: true,
            enableAutCC: true,
            enablePreallocPC: false,
            enablePubTWCC: false,
            enableSubTWCC: true,
            enablePubRTX: true,
            enableSubRTX: true,
          },
        },
        join_ts: Date.now(),
        ortc: options.ortcInfo,
      },
    };
  }

  private selectRtpCapabilities(ortc: AgoraOrtc): AgoraRtpCapabilities {
    const rtpCapabilities = ortc.rtpCapabilities ?? {};
    return (
      rtpCapabilities.sendrecv ??
      rtpCapabilities.recv ??
      rtpCapabilities.send ??
      rtpCapabilities
    );
  }

  private extractFingerprint(
    dtlsParameters: AgoraOrtc['dtlsParameters'],
  ): string {
    const [primary] = dtlsParameters?.fingerprints ?? [];
    if (!primary?.fingerprint) return '';

    const algorithm = primary.hashFunction ?? primary.algorithm ?? 'sha-256';
    return `${algorithm} ${primary.fingerprint}`;
  }

  private buildCandidateLines(candidates: AgoraCandidate[]): string[] {
    return candidates.map((candidate, index) => {
      const foundation = candidate.foundation ?? `candidate${index}`;
      const protocol = candidate.protocol ?? 'udp';
      const priority = candidate.priority ?? 2103266323;
      const candidateType = candidate.type ?? 'host';

      let line = `a=candidate:${foundation} 1 ${protocol} ${priority} ${candidate.ip} ${candidate.port} typ ${candidateType}`;
      if (candidate.generation != null) {
        line += ` generation ${candidate.generation}`;
      }
      return line;
    });
  }

  private answerDirection(offerDirection: string): string {
    if (offerDirection === 'sendonly') return 'recvonly';
    if (offerDirection === 'recvonly') return 'sendonly';
    if (offerDirection === 'sendrecv') return 'sendrecv';
    return 'inactive';
  }

  private primaryVideoStream(): VideoStreamInfo | null {
    if (!this.declareRemoteVideoSsrc) return null;
    for (const stream of this.videoStreams.values()) {
      if (typeof stream.ssrcId === 'number') return stream;
    }
    return null;
  }

  private bundleMids(offerInfo: OfferSdpInfo): string {
    const [group] = offerInfo.parsedSdp.groups ?? [];
    return group?.mids || '0 1';
  }

  private buildSessionSdpLines(
    bundleMids: string,
    extmapAllowMixed: boolean,
  ): string[] {
    const lines = [
      'v=0',
      'o=- 0 0 IN IP4 127.0.0.1',
      's=AgoraGateway',
      't=0 0',
      `a=group:BUNDLE ${bundleMids}`,
      'a=ice-lite',
    ];
    if (extmapAllowMixed) {
      lines.push('a=extmap-allow-mixed');
    }
    lines.push('a=msid-semantic: WMS');
    return lines;
  }

  private payloadTypesForMedia(
    codecs: AgoraCodec[],
    media: ParsedSdpMedia,
  ): string[] {
    const payloadTypes = codecs.map((codec) => String(codec.payloadType));
    if (payloadTypes.length > 0) return payloadTypes;
    return media.payloads.split(/\s+/).filter(Boolean);
  }

  private buildTransportLines(options: {
    mediaType: string;
    payloads: string;
    iceUfrag: string;
    icePwd: string;
    fingerprint: string;
    mid: string;
  }): string[] {
    return [
      `m=${options.mediaType} 9 UDP/TLS/RTP/SAVPF ${options.payloads}`,
      'c=IN IP4 127.0.0.1',
      'a=rtcp:9 IN IP4 0.0.0.0',
      `a=ice-ufrag:${options.iceUfrag}`,
      `a=ice-pwd:${options.icePwd}`,
      'a=ice-options:trickle',
      `a=fingerprint:${options.fingerprint}`,
      'a=setup:active',
      `a=mid:${options.mid}`,
    ];
  }

  private buildExtensionLines(
    offerExtensions: OfferSdpInfo['audioExtensions'],
    answerExtensions: AgoraExtension[],
  ): string[] {
    const offerExtMap = new Map<string, number>();
    for (const { extensionName, entry } of offerExtensions) {
      if (extensionName != null && entry != null) {
        offerExtMap.set(extensionName, entry);
      }
    }

    const lines: string[] = [];
    for (const { extensionName } of answerExtensions) {
      if (!extensionName) continue;
      const entry = offerExtMap.get(extensionName);
      if (entry == null) continue;
      lines.push(`a=extmap:${entry} ${extensionName}`);
    }
    return lines;
  }

  private buildCodecLines(codecs: AgoraCodec[]): string[] {
    const codecLines: string[] = [];
    for (const codec of codecs) {
      const payloadType = codec.payloadType;
      const codecName = codec.rtpMap?.encodingName ?? '';
      const clockRate = codec.rtpMap?.clockRate ?? 90000;
      const encodingParameters = codec.rtpMap?.encodingParameters;

      if (encodingParameters) {
        codecLines.push(
          `a=rtpmap:${payloadType} ${codecName}/${clockRate}/${encodingParameters}`,
        );
      } else {
        codecLines.push(`a=rtpmap:${payloadType} ${codecName}/${clockRate}`);
      }

      for (const feedback of codec.rtcpFeedbacks ?? []) {
        const feedbackType = feedback.type;
        const feedbackParameter = feedback.parameter;
        if (feedbackParameter) {
          codecLines.push(
            `a=rtcp-fb:${payloadType} ${feedbackType} ${feedbackParameter}`,
          );
        } else {
          codecLines.push(`a=rtcp-fb:${payloadType} ${feedbackType}`);
        }
      }

      const parameterEntries = Object.entries(codec.fmtp?.parameters ?? {});
      if (parameterEntries.length > 0) {
        const parameterString = parameterEntries
          .map(([key, value]) => `${key}=${value}`)
          .join(';');
        codecLines.push(`a=fmtp:${payloadType} ${parameterString}`);
      }
    }
    return codecLines;
  }

  private buildVideoSsrcLines(
    primaryVideoStream: VideoStreamInfo | null,
  ): string[] {
    if (!primaryVideoStream || typeof primaryVideoStream.ssrcId !== 'number') {
      return [];
    }

    const videoSsrc = primaryVideoStream.ssrcId;
    const rtxSsrc = primaryVideoStream.rtxSsrcId;
    const cname = primaryVideoStream.cname || 'agora';
    const ssrcLines = [
      'a=msid:agora agora-video',
      `a=ssrc:${videoSsrc} cname:${cname}`,
      `a=ssrc:${videoSsrc} msid:agora agora-video`,
      `a=ssrc:${videoSsrc} mslabel:agora`,
      `a=ssrc:${videoSsrc} label:agora-video`,
    ];
    if (typeof rtxSsrc === 'number') {
      ssrcLines.push(`a=ssrc-group:FID ${videoSsrc} ${rtxSsrc}`);
      ssrcLines.push(`a=ssrc:${rtxSsrc} cname:${cname}`);
    }
    return ssrcLines;
  }

  private buildMediaSectionLines(options: {
    media: ParsedSdpMedia;
    index: number;
    caps: AgoraRtpCapabilities;
    offerInfo: OfferSdpInfo;
    iceUfrag: string;
    icePwd: string;
    fingerprint: string;
    candidateLines: string[];
    primaryVideoStream: VideoStreamInfo | null;
  }): string[] {
    const mediaType = options.media.type || 'audio';
    let answerDirection = this.answerDirection(
      options.media.direction ?? 'sendonly',
    );
    if (mediaType === 'audio' && this.disableAudioAnswer) {
      answerDirection = 'inactive';
    }

    const isAudio = mediaType === 'audio';
    const codecs =
      (isAudio ? options.caps.audioCodecs : options.caps.videoCodecs) ?? [];
    const answerExtensions =
      (isAudio ? options.caps.audioExtensions : options.caps.videoExtensions) ??
      [];
    const offerExtensions =
      mediaType === 'audio'
        ? options.offerInfo.audioExtensions
        : options.offerInfo.videoExtensions;

    const payloads = this.payloadTypesForMedia(codecs, options.media).join(' ');
    const mid = String(options.media.mid ?? String(options.index));

    const sdpLines = this.buildTransportLines({
      mediaType,
      payloads,
      iceUfrag: options.iceUfrag,
      icePwd: options.icePwd,
      fingerprint: options.fingerprint,
      mid,
    });
    sdpLines.push(...options.candidateLines);
    sdpLines.push(
      ...this.buildExtensionLines(offerExtensions, answerExtensions),
    );
    sdpLines.push(`a=${answerDirection}`, 'a=rtcp-mux', 'a=rtcp-rsize');
    sdpLines.push(...this.buildCodecLines(codecs));
    if (mediaType === 'video') {
      sdpLines.push(...this.buildVideoSsrcLines(options.primaryVideoStream));
    }
    return sdpLines;
  }

  private generateAnswerSdp(
    ortc: AgoraOrtc,
    offerInfo: OfferSdpInfo,
  ): string | null {
    try {
      const iceParameters = ortc.iceParameters;
      const caps = this.selectRtpCapabilities(ortc);
      const iceUfrag = iceParameters?.iceUfrag || tokenHex(4);
      const icePwd = iceParameters?.icePwd || tokenHex(16);
      const fingerprint = this.extractFingerprint(ortc.dtlsParameters);
      if (!fingerprint) return null;

      const mediaSections = offerInfo.parsedSdp.media;
      if (mediaSections.length === 0) return null;

      const sdpLines = this.buildSessionSdpLines(
        this.bundleMids(offerInfo),
        offerInfo.extmapAllowMixed,
      );
      const candidateLines = this.buildCandidateLines(
        iceParameters?.candidates ?? [],
      );
      const primaryVideoStream = this.primaryVideoStream();

      mediaSections.forEach((media, index) => {
        sdpLines.push(
          ...this.buildMediaSectionLines({
            media,
            index,
            caps,
            offerInfo,
            iceUfrag,
            icePwd,
            fingerprint,
            candidateLines,
            primaryVideoStream,
          }),
        );
      });

      const answerSdp = `${sdpLines.join('\r\n')}\r\n`;
      return validateSdp(answerSdp) ? answerSdp : null;
    } catch {
      return null;
    }
  }

  private fireConnectionLost(): void {
    if (this.onConnectionLost) {
      const callback = this.onConnectionLost;
      this.onConnectionLost = null;
      callback();
    }
  }
}

function validateSdp(sdp: string): boolean {
  if (!sdp.trim()) return false;

  let hasVersion = false;
  let hasOrigin = false;
  let hasSessionName = false;
  let hasTiming = false;
  let mediaCount = 0;

  for (const line of sdp.split('\r\n')) {
    if (line.startsWith('v=')) hasVersion = true;
    else if (line.startsWith('o=')) hasOrigin = true;
    else if (line.startsWith('s=')) hasSessionName = true;
    else if (line.startsWith('t=')) hasTiming = true;
    else if (line.startsWith('m=')) mediaCount += 1;
  }

  return (
    hasVersion && hasOrigin && hasSessionName && hasTiming && mediaCount >= 1
  );
}

function findExistingVideoStreams(payload: unknown): Array<[number, number]> {
  const found: Array<[number, number]> = [];

  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (!isRecord(node)) return;

    const stream = extractExistingVideoStream(node);
    if (stream) found.push(stream);
    for (const value of Object.values(node)) visit(value);
  };

  visit(payload);

  const deduped: Array<[number, number]> = [];
  const seen = new Set<string>();
  for (const stream of found) {
    const key = `${stream[0]}:${stream[1]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(stream);
  }
  return deduped;
}

function extractExistingVideoStream(
  node: Record<string, unknown>,
): [number, number] | null {
  const uid = node.uid;
  const ssrcId = node.ssrcId;
  const hasVideoMarker =
    node.video === true ||
    node.stream_type === 'video' ||
    node.type === 'video' ||
    node.codec === 'h264' ||
    node.codec === 'h265' ||
    node.codec === 'video' ||
    node.rtxSsrcId != null;

  if (!hasVideoMarker) return null;
  if (typeof uid !== 'number' || typeof ssrcId !== 'number') return null;
  return [uid, ssrcId];
}
