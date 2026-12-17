// Ported from homeassistant_petkit/agora_api.py

import { createHash, randomInt } from 'node:crypto';

import { requireShape } from '../../responseShape.ts';
import {
  ChooseServerResponseCheck,
  DetailCheck,
  EdgeCheck,
} from './agoraSchemas.ts';
import {
  AGORA_RESPONSE_FLAGS,
  AGORA_SERVICE_IDS,
  AGORA_WEBCS_BACKUP_DOMAINS,
  AGORA_WEBCS_DOMAINS,
} from './constants.ts';

export type AgoraFetch = typeof fetch;

const AGORA_HTTP_TIMEOUT_MS = 10_000;

export interface AgoraEdgeAddress {
  ip: string;
  port: number;
  username: string | null;
  credentials: string | null;
  ticket: string | null;
  fingerprint: string | null;
}

interface AgoraResponseBlock {
  code: number;
  addresses: AgoraEdgeAddress[];
  ticket: string;
  uid: number;
  cid: number;
  cname: string;
  detail: Record<string, unknown>;
  flag: number;
}

/** A choose-server reply: its primary block, and every block by flag. */
export interface AgoraResponse extends AgoraResponseBlock {
  serverTs: number;
  opid: number;
  responses: Map<number, AgoraResponseBlock>;
}

function deriveAgoraPassword(uid: number | string): string {
  return createHash('sha256').update(String(uid), 'utf8').digest('hex');
}

function mergeObjects(
  ...objects: Array<Record<string, unknown> | null | undefined>
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const object of objects) {
    if (!object) continue;
    for (const [key, value] of Object.entries(object)) {
      if (value != null) merged[key] = value;
    }
  }
  return merged;
}

const CHOOSE_SERVER_REQUEST = 'Agora choose-server';

function parseEdgeAddresses(
  edgesServices: readonly unknown[],
  detail: Record<string, unknown>,
  detailPath: string,
  uid: number,
  ticket: string,
): AgoraEdgeAddress[] {
  const fields = requireShape(
    DetailCheck,
    detail,
    CHOOSE_SERVER_REQUEST,
    detailPath,
  );

  // The fallback username and the TURN credential both derive from the uid,
  // never from a server-supplied username, so the credential stays valid when
  // detail 8 differs from the uid.
  const username = String(fields['8'] || uid);
  const credentials = fields['4'] || deriveAgoraPassword(String(uid));

  const fingerprints = (fields['19'] ?? '')
    .split(';')
    .map((entry) => entry.trim())
    .filter(Boolean);

  return edgesServices
    .map((edge, index): AgoraEdgeAddress | null => {
      if (!EdgeCheck.Check(edge)) return null;
      const ip = edge.ip;
      const port = Number(edge.port);
      if (!port) return null;

      return {
        ip,
        port,
        username,
        credentials,
        ticket,
        fingerprint: fingerprints[index] ?? null,
      };
    })
    .filter((entry): entry is AgoraEdgeAddress => entry != null);
}

/**
 * A choose-server reply as the response the live session joins with. A reply
 * of another shape is a `ResponseShapeError`, one without a successful buffer
 * an `Error`; either way the next Agora domain is tried.
 */
export function parseAgoraApiResponse(value: unknown): AgoraResponse {
  const responseData = requireShape(
    ChooseServerResponseCheck,
    value,
    CHOOSE_SERVER_REQUEST,
  );
  const responseBody = responseData.response_body ?? [];
  if (responseBody.length === 0) {
    throw new Error('Agora response_body is empty');
  }

  const detailBase = responseData.detail ?? {};
  const responsesByFlag = new Map<number, AgoraResponseBlock>();

  for (const [index, responseItem] of responseBody.entries()) {
    const buffer = responseItem.buffer ?? {};
    const code = Number(buffer.code ?? -1);
    if (code !== 0) continue;

    const flag = Number(buffer.flag ?? 0);
    const uid = Number(buffer.uid ?? 0);
    const ticket = buffer.cert ?? '';
    const detail = mergeObjects(detailBase, buffer.detail ?? {}, { uid });

    responsesByFlag.set(flag, {
      code,
      addresses: parseEdgeAddresses(
        buffer.edges_services ?? [],
        detail,
        `/response_body/${index}/buffer/detail`,
        uid,
        ticket,
      ),
      ticket,
      uid,
      cid: Number(buffer.cid ?? 0),
      cname: buffer.cname ?? '',
      detail,
      flag,
    });
  }

  if (responsesByFlag.size === 0) {
    throw new Error('Agora API response did not contain a successful buffer');
  }

  const primary =
    responsesByFlag.get(AGORA_RESPONSE_FLAGS.CHOOSE_SERVER) ??
    responsesByFlag.values().next().value;

  if (!primary) {
    throw new Error('Agora API response did not contain a successful buffer');
  }

  return {
    code: primary.code,
    addresses: primary.addresses,
    ticket: primary.ticket,
    uid: primary.uid,
    cid: primary.cid,
    cname: primary.cname,
    serverTs: responseData.enter_ts ?? Date.now(),
    detail: primary.detail,
    flag: primary.flag,
    opid: responseData.opid ?? 0,
    responses: responsesByFlag,
  };
}

export function getAgoraGatewayAddresses(
  response: AgoraResponse,
): AgoraEdgeAddress[] {
  const gateway = response.responses.get(AGORA_RESPONSE_FLAGS.CHOOSE_SERVER);
  if (gateway) return gateway.addresses;
  if (response.flag === AGORA_RESPONSE_FLAGS.CHOOSE_SERVER) {
    return response.addresses;
  }
  return [];
}

function getAgoraTurnAddresses(response: AgoraResponse): AgoraEdgeAddress[] {
  const turn = response.responses.get(
    AGORA_RESPONSE_FLAGS.CLOUD_PROXY_FALLBACK,
  );
  if (turn) return turn.addresses;
  if (response.flag === AGORA_RESPONSE_FLAGS.CLOUD_PROXY_FALLBACK) {
    return response.addresses;
  }
  return [];
}

/** A TURN server as a WebRTC peer takes it. */
export interface AgoraIceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export function getAgoraIceServers(
  response: AgoraResponse,
  options?: {
    useAllTurnServers?: boolean;
    newTurnMode?: 1 | 2 | 3 | 4;
  },
): AgoraIceServer[] {
  const turnAddresses = getAgoraTurnAddresses(response);
  const addresses =
    turnAddresses.length > 0 ? turnAddresses : response.addresses;
  if (addresses.length === 0) return [];

  const selected = options?.useAllTurnServers
    ? addresses
    : addresses.slice(0, 1);
  const newTurnMode = options?.newTurnMode ?? 4;
  const servers: AgoraIceServer[] = [];

  for (const address of selected) {
    const username = address.username ?? undefined;
    const credential = address.credentials ?? undefined;

    if (newTurnMode === 1 || newTurnMode === 4) {
      servers.push({
        urls: `turn:${address.ip}:3478?transport=udp`,
        username,
        credential,
      });
    }
    if (newTurnMode === 2 || newTurnMode === 4) {
      servers.push({
        urls: `turn:${address.ip}:3478?transport=tcp`,
        username,
        credential,
      });
    }
    if (newTurnMode === 3 || newTurnMode === 4) {
      servers.push({
        urls: `turns:${address.ip.replaceAll('.', '-')}.edge.agora.io:443?transport=tcp`,
        username,
        credential,
      });
    }
  }

  return servers;
}

/**
 * The `ap_response` an edge join carries: the block for `flag` when the reply
 * has one, else the primary block.
 */
export function toAgoraApResponse(
  response: AgoraResponse,
  flag?: number,
): Record<string, unknown> {
  const flagged = flag == null ? undefined : response.responses.get(flag);
  const block = flagged ?? response;
  return {
    code: block.code,
    server_ts: response.serverTs,
    uid: block.uid,
    cid: block.cid,
    cname: block.cname,
    detail: block.detail,
    flag: block.flag,
    opid: response.opid,
    cert: block.ticket,
    ticket: block.ticket,
  };
}

function buildChooseServerPayload(options: {
  appId: string;
  token: string;
  channelName: string;
  userId: number;
  stringUid: string;
  serviceFlags: number[];
  sid: string;
  uri: number;
  role: number;
  areaCode: string;
}): Record<string, unknown> {
  const clientTs = Date.now();
  const opid = randomInt(0, 1_000_000_000_000);

  const detail = mergeObjects(
    { '11': options.areaCode },
    options.role ? { '17': String(options.role) } : null,
    { '22': options.areaCode },
    options.stringUid ? { '6': options.stringUid } : null,
  );

  return {
    appid: options.appId,
    client_ts: clientTs,
    opid,
    sid: options.sid,
    request_bodies: [
      {
        uri: options.uri,
        buffer: {
          cname: options.channelName,
          detail,
          key: options.token,
          service_ids: options.serviceFlags,
          uid: options.userId,
        },
      },
    ],
  };
}

async function callAgoraEndpoint(
  domain: string,
  requestPayload: Record<string, unknown>,
  fetchImpl: AgoraFetch,
  proxyServer?: string | null,
): Promise<unknown> {
  const url = proxyServer
    ? `https://${proxyServer}/ap/?url=${domain}/api/v2/transpond/webrtc?v=2`
    : `https://${domain}/api/v2/transpond/webrtc?v=2`;

  const formData = new FormData();
  formData.append(
    'request',
    new Blob([JSON.stringify(requestPayload)], { type: 'application/json' }),
  );

  const response = await fetchImpl(url, {
    method: 'POST',
    body: formData,
    // Bound each choose-server call so a hung socket can't stall the whole
    // (sequential, multi-domain) live-feed open indefinitely.
    signal: AbortSignal.timeout(AGORA_HTTP_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(
      `Agora API returned status=${response.status}: ${await response.text()}`,
    );
  }

  return response.json();
}

export async function chooseAgoraServer(
  options: {
    appId: string;
    token: string;
    channelName: string;
    userId: number;
    stringUid?: string;
    role?: number;
    areaCode?: string;
    serviceFlags?: number[];
    sid?: string;
    proxyServer?: string | null;
  },
  fetchImpl: AgoraFetch = fetch,
): Promise<AgoraResponse> {
  const stringUid = options.stringUid ?? String(options.userId);
  const serviceFlags = options.serviceFlags ?? [
    AGORA_SERVICE_IDS.CHOOSE_SERVER,
    AGORA_SERVICE_IDS.CLOUD_PROXY_FALLBACK,
  ];
  const sid = options.sid ?? String(randomInt(0, 2 ** 31));

  const payload = buildChooseServerPayload({
    appId: options.appId,
    token: options.token,
    channelName: options.channelName,
    userId: options.userId,
    stringUid,
    serviceFlags,
    sid,
    uri: 22,
    role: options.role ?? 1,
    areaCode: options.areaCode ?? 'CN,GLOBAL',
  });

  const domains = [...AGORA_WEBCS_DOMAINS, ...AGORA_WEBCS_BACKUP_DOMAINS];
  let lastError: unknown;

  for (const domain of domains) {
    try {
      const response = await callAgoraEndpoint(
        domain,
        payload,
        fetchImpl,
        options.proxyServer,
      );
      return parseAgoraApiResponse(response);
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('All Agora endpoints failed');
}
