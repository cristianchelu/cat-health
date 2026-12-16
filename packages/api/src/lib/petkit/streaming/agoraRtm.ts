// Ported from homeassistant_petkit/agora_rtm.py

import {
  setTimeout as setTimeoutNode,
  clearTimeout as clearTimeoutNode,
} from 'node:timers';

import { isRecord } from 'shared';

import type { LiveFeed } from '../types/liveFeed.ts';
import { AGORA_SIGNALING_DOMAINS, AGORA_SIGNALING_PATH } from './constants.ts';

export type AgoraFetch = typeof fetch;

const HEARTBEAT_INTERVAL_MS = 500;
const AGORA_RTM_TIMEOUT_MS = 10_000;
const START_LIVE_RETRIES = 5;
const START_LIVE_RETRY_DELAY_MS = 1000;
const HEARTBEAT_MAX_FAILURES = 10;

const SUCCESS_CODES = new Set(['message_sent', 'message_delivered']);
const STOP_SUCCESS_CODES = new Set([
  'message_sent',
  'message_delivered',
  'message_offline',
]);

export interface AgoraRtmCredentials {
  appUserId: string;
  deviceUserId: string;
  token: string;
}

export function extractAgoraRtmCredentials(
  liveFeed: LiveFeed,
): AgoraRtmCredentials | null {
  const appUserId = String(liveFeed.appRtmUserId ?? '').trim();
  const deviceUserId = String(liveFeed.devRtmUserId ?? '').trim();
  const token = String(liveFeed.rtmToken ?? '').trim();

  if (!appUserId || !deviceUserId || !token) {
    return null;
  }

  return { appUserId, deviceUserId, token };
}

/** The signaling reply's object, or an empty one when it is not a JSON object. */
function readSignalingReply(text: string): Record<string, unknown> {
  if (!text) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function buildSignalingUrl(options: {
  appId: string;
  appUserId: string;
  domain: string;
  waitForAck: boolean;
}): string {
  const encodedUserId = encodeURIComponent(options.appUserId);
  const path = AGORA_SIGNALING_PATH.replace('{appId}', options.appId).replace(
    '{userId}',
    encodedUserId,
  );
  const query = options.waitForAck ? '?wait_for_ack=true' : '';
  return `https://${options.domain}${path}${query}`;
}

async function sendAgoraRtmCommand(
  options: {
    appId: string;
    credentials: AgoraRtmCredentials;
    command: string;
    payload?: Record<string, unknown> | null;
    waitForAck?: boolean;
    acceptedCodes?: Set<string>;
    preferredDomain?: string | null;
    preferredPath?: string | null;
  },
  fetchImpl: AgoraFetch,
): Promise<{ ok: boolean; preferredDomain?: string; preferredPath?: string }> {
  const acceptedCodes = options.acceptedCodes ?? SUCCESS_CODES;
  const messageData: Record<string, unknown> = { cmd: options.command };
  if (options.payload != null) {
    messageData.payload = options.payload;
  }

  const requestBody = {
    destination: options.credentials.deviceUserId,
    enable_offline_messaging: false,
    enable_historical_messaging: false,
    payload: JSON.stringify(messageData),
  };

  const headers = {
    'Content-Type': 'application/json',
    'x-agora-token': options.credentials.token,
    'x-agora-uid': options.credentials.appUserId,
    Authorization: `agora token=${options.credentials.token}`,
  };

  const domains: string[] = [...AGORA_SIGNALING_DOMAINS];
  const preferred = options.preferredDomain;
  if (preferred && domains.includes(preferred)) {
    domains.splice(domains.indexOf(preferred), 1);
    domains.unshift(preferred);
  }

  for (const domain of domains) {
    const url = buildSignalingUrl({
      appId: options.appId,
      appUserId: options.credentials.appUserId,
      domain,
      waitForAck: options.waitForAck ?? false,
    });

    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(AGORA_RTM_TIMEOUT_MS),
      });

      if (response.status === 404) continue;
      if (response.status !== 200) continue;

      const responseText = await response.text();
      const data = readSignalingReply(responseText);

      const result = String(data.result ?? '').toLowerCase();
      const code = String(data.code ?? '').toLowerCase();
      if (result === 'success' && acceptedCodes.has(code)) {
        return {
          ok: true,
          preferredDomain: domain,
          preferredPath: AGORA_SIGNALING_PATH,
        };
      }
    } catch {
      continue;
    }
  }

  return { ok: false };
}

export class AgoraRtmSignaling {
  private readonly appId: string;
  private readonly fetchImpl: AgoraFetch;
  private readonly isSd: number;
  private credentials: AgoraRtmCredentials | null = null;
  private preferredDomain: string | null = null;
  private heartbeatTimer: ReturnType<typeof setTimeoutNode> | null = null;
  private heartbeatActive = false;
  private heartbeatFailures = 0;

  constructor(
    appId: string,
    options?: { isSd?: number; fetchImpl?: AgoraFetch },
  ) {
    this.appId = appId;
    this.isSd = options?.isSd ?? 0;
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  async startLive(liveFeed: LiveFeed): Promise<boolean> {
    const credentials = extractAgoraRtmCredentials(liveFeed);
    if (!credentials) return false;

    this.credentials = credentials;

    for (let attempt = 0; attempt < START_LIVE_RETRIES; attempt++) {
      const result = await sendAgoraRtmCommand(
        {
          appId: this.appId,
          credentials,
          command: 'start_live',
          payload: { isSD: this.isSd },
          waitForAck: true,
          acceptedCodes: SUCCESS_CODES,
          preferredDomain: this.preferredDomain,
        },
        this.fetchImpl,
      );

      if (result.ok) {
        if (result.preferredDomain) {
          this.preferredDomain = result.preferredDomain;
        }
        this.startHeartbeat();
        return true;
      }

      if (attempt < START_LIVE_RETRIES - 1) {
        await new Promise((resolve) =>
          setTimeout(resolve, START_LIVE_RETRY_DELAY_MS),
        );
      }
    }

    return false;
  }

  async stopLive(sendStop = true): Promise<void> {
    this.stopHeartbeat();

    if (!sendStop || !this.credentials) {
      this.credentials = null;
      return;
    }

    await sendAgoraRtmCommand(
      {
        appId: this.appId,
        credentials: this.credentials,
        command: 'stop_live',
        waitForAck: false,
        acceptedCodes: STOP_SUCCESS_CODES,
        preferredDomain: this.preferredDomain,
      },
      this.fetchImpl,
    );

    this.credentials = null;
  }

  updateTokens(liveFeed: LiveFeed): void {
    const credentials = extractAgoraRtmCredentials(liveFeed);
    if (!credentials || !this.credentials) return;

    if (
      this.credentials.appUserId === credentials.appUserId &&
      this.credentials.deviceUserId === credentials.deviceUserId
    ) {
      this.credentials = credentials;
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatFailures = 0;
    this.heartbeatActive = true;
    this.scheduleHeartbeat();
  }

  private scheduleHeartbeat(): void {
    // Self-scheduling: each send completes before the next is queued, so slow
    // responses can't stack up concurrent in-flight heartbeats (as setInterval
    // would). Matches upstream's `await send; await sleep(0.5)` loop.
    this.heartbeatTimer = setTimeoutNode(() => {
      void this.runHeartbeatTick();
    }, HEARTBEAT_INTERVAL_MS);
  }

  private async runHeartbeatTick(): Promise<void> {
    if (!this.heartbeatActive) return;
    await this.sendHeartbeat();
    if (this.heartbeatActive) {
      this.scheduleHeartbeat();
    }
  }

  private stopHeartbeat(): void {
    this.heartbeatActive = false;
    if (this.heartbeatTimer) {
      clearTimeoutNode(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private async sendHeartbeat(): Promise<void> {
    if (!this.credentials) return;

    const result = await sendAgoraRtmCommand(
      {
        appId: this.appId,
        credentials: this.credentials,
        command: 'live_heartbeat',
        payload: { isSD: this.isSd },
        waitForAck: false,
        acceptedCodes: SUCCESS_CODES,
        preferredDomain: this.preferredDomain,
      },
      this.fetchImpl,
    );

    if (result.ok) {
      this.heartbeatFailures = 0;
      return;
    }

    this.heartbeatFailures += 1;
    if (this.heartbeatFailures >= HEARTBEAT_MAX_FAILURES) {
      this.stopHeartbeat();
    }
  }
}
