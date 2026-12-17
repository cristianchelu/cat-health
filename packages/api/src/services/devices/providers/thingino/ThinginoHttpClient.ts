import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { isRecord } from 'shared';

import {
  readBodyWithin,
  ResponseTooLarge,
} from '../../../../helpers/boundedFetch.ts';
import { fetchDeviceUrl } from '../../../../helpers/deviceUrl.ts';

/** The query parameter the WebUI token travels in. */
const TOKEN_PARAM = 'token';
const REQUEST_TIMEOUT_MS = 12_000;
const DOWNLOAD_TIMEOUT_MS = 90_000;
/** The agent's JSON answers are a few kilobytes. */
const JSON_MAX_BYTES = 2_000_000;
/** Well above a 4K JPEG. */
const BUFFER_MAX_BYTES = 20_000_000;
/** Well above one recording segment. */
const DOWNLOAD_MAX_BYTES = 1_000_000_000;

type RequestOptions = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  extraQuery?: Record<string, string>;
  timeoutMs?: number;
};

/** How the client reaches a camera; tests pass a double. */
export type CameraFetch = (
  url: string | URL,
  init?: RequestInit,
) => Promise<Response>;

/** Every hop checked by `fetchDeviceUrl`, the token left behind off the camera's host. */
const fetchCamera: CameraFetch = (url, init) =>
  fetchDeviceUrl(url, init, { credentialParams: [TOKEN_PARAM] });

export class ThinginoHttpError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ThinginoHttpError';
    this.status = status;
  }
}

export class ThinginoHttpClient {
  private readonly origin: string;
  private readonly token: string;
  private readonly fetchFn: CameraFetch;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    origin: string,
    token: string,
    fetchFn: CameraFetch = fetchCamera,
  ) {
    this.origin = origin;
    this.token = token;
    this.fetchFn = fetchFn;
  }

  async getJson(
    path: string,
    extraQuery?: Record<string, string>,
    timeoutMs?: number,
  ): Promise<unknown> {
    const readText = (response: Response) =>
      readBodyWithin(response, JSON_MAX_BYTES).then((body) =>
        body.toString('utf8'),
      );
    const text = await this.request(path, { extraQuery, timeoutMs }, readText);
    if (!text.trim() || isEmptyCgiChunk(text)) {
      const retry = await this.request(
        path,
        { extraQuery, timeoutMs },
        readText,
      );
      return retry ? parseCameraJson(retry) : null;
    }
    return parseCameraJson(text);
  }

  async getBuffer(
    path: string,
    extraQuery?: Record<string, string>,
    timeoutMs?: number,
  ): Promise<Buffer> {
    return this.request(path, { extraQuery, timeoutMs }, (response) =>
      readBodyWithin(response, BUFFER_MAX_BYTES),
    );
  }

  async downloadToFile(
    path: string,
    extraQuery: Record<string, string>,
    destPath: string,
  ): Promise<void> {
    await this.request(
      path,
      { extraQuery, timeoutMs: DOWNLOAD_TIMEOUT_MS },
      async (response) => {
        if (!response.body) {
          throw new Error('Camera returned an empty body');
        }
        // lib.dom's and @types/node's ReadableStream disagree on `closed`; at runtime they are one class.
        const nodeStream = Readable.fromWeb(
          response.body as import('node:stream/web').ReadableStream,
        );
        await pipeline(
          nodeStream,
          limitBytes(DOWNLOAD_MAX_BYTES),
          createWriteStream(destPath),
        );
      },
    );
  }

  agentPath(subpath: string): string {
    return `/x/agent.cgi/api/v1/${subpath.replace(/^\//, '')}`;
  }

  /**
   * One request at a time per camera, its timeout covering `read` as well as
   * the headers, so a body that stops arriving still fails.
   */
  private request<T>(
    path: string,
    options: RequestOptions,
    read: (response: Response) => Promise<T>,
  ): Promise<T> {
    const run = this.queue.then(
      () => this.send(path, options, read),
      () => this.send(path, options, read),
    );
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async send<T>(
    path: string,
    options: RequestOptions,
    read: (response: Response) => Promise<T>,
  ): Promise<T> {
    const url = this.buildUrl(path, options.extraQuery);
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      options.timeoutMs ?? REQUEST_TIMEOUT_MS,
    );
    try {
      const response = await this.fetchFn(url, {
        method: options.method ?? 'GET',
        headers: {
          accept: 'application/json',
          connection: 'close',
          ...options.headers,
        },
        body: options.body,
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new ThinginoHttpError(
          `Camera HTTP ${response.status}`,
          response.status,
        );
      }
      return await read(response);
    } catch (error) {
      if (error instanceof ThinginoHttpError) throw error;
      if (error instanceof ResponseTooLarge) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Camera request failed: ${redactToken(message, this.token)}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private buildUrl(path: string, extraQuery?: Record<string, string>): string {
    const url = new URL(path, this.origin);
    url.searchParams.set(TOKEN_PARAM, this.token);
    if (extraQuery) {
      for (const [key, value] of Object.entries(extraQuery)) {
        url.searchParams.set(key, value);
      }
    }
    return url.toString();
  }
}

/** Passes bytes through until more than `maxBytes` have gone by, then fails. */
function limitBytes(maxBytes: number): Transform {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      seen += chunk.length;
      if (seen > maxBytes) callback(new ResponseTooLarge(maxBytes));
      else callback(null, chunk);
    },
  });
}

export function unwrapAgentValue(payload: unknown, key?: string): unknown {
  if (typeof payload === 'string') {
    if (payload.startsWith('unsupported setting path')) return null;
    return payload;
  }
  if (!isRecord(payload)) return payload;
  if ('value' in payload) return payload.value;
  if (key && key in payload) return payload[key];
  return payload;
}

export function parseFileManagerNames(payload: unknown): string[] {
  if (Array.isArray(payload)) {
    return payload.flatMap(entryName);
  }
  if (!isRecord(payload)) return [];
  const list =
    payload.entries ?? payload.files ?? payload.items ?? payload.list ?? [];
  if (!Array.isArray(list)) return [];
  return list.flatMap(entryName);
}

function entryName(entry: unknown): string[] {
  if (!isRecord(entry)) return [];
  const absolute = entry.path;
  if (typeof absolute === 'string' && absolute.startsWith('/')) {
    return [absolute];
  }
  const name = entry.name ?? entry.filename;
  return typeof name === 'string' && name.length > 0 ? [name] : [];
}

/** JPEG start-of-image marker. */
const JPEG_SOI = 0xffd8;

export function isJpegBuffer(buffer: Buffer): boolean {
  return buffer.length >= 2 && buffer.readUInt16BE(0) === JPEG_SOI;
}

async function parseJsonBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  return parseCameraJson(text);
}

/** Where a JSON value starts, once the CGI framing around it is skipped. */
const JSON_START = /[{[]/;
const CRLF = Buffer.from('\r\n');

function isEmptyCgiChunk(text: string): boolean {
  const trimmed = text.trim();
  if (
    /transfer-encoding:\s*chunked/i.test(trimmed) &&
    trimmed.search(JSON_START) < 0 &&
    !/unsupported setting path/.test(trimmed)
  ) {
    return true;
  }
  const decoded = decodeCgiFramedBody(trimmed);
  return decoded !== trimmed && decoded.trim() === '';
}

/**
 * Thingino CGI can prefix JSON with a second HTTP header block and
 * `Transfer-Encoding: chunked` sizes in the body. Large payloads split
 * mid-object (`1000\\r\\n{…}\\r\\n4F3\\r\\n…`).
 */
export function parseCameraJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const decoded = decodeCgiFramedBody(trimmed).trim() || trimmed;
  try {
    const parsed: unknown = JSON.parse(decoded);
    return parsed;
  } catch {
    /* try to recover a JSON value from leftover CGI framing */
  }
  const unsupported = decoded.match(/unsupported setting path:[^\r\n]*/);
  if (unsupported) return unsupported[0];
  const start = decoded.search(JSON_START);
  if (start < 0) {
    if (/transfer-encoding:\s*chunked/i.test(trimmed)) return null;
    throw new Error('Camera returned non-JSON');
  }
  const slice = decoded.slice(start);
  try {
    const parsed: unknown = JSON.parse(slice);
    return parsed;
  } catch {
    const end = Math.max(slice.lastIndexOf('}'), slice.lastIndexOf(']'));
    if (end >= 0) {
      const parsed: unknown = JSON.parse(slice.slice(0, end + 1));
      return parsed;
    }
    throw new Error('Camera returned non-JSON');
  }
}

function decodeCgiFramedBody(text: string): string {
  if (!/transfer-encoding:\s*chunked/i.test(text)) return text;
  const headerEnd = text.search(/\r\n\r\n/);
  const body = headerEnd >= 0 ? text.slice(headerEnd + 4) : text;
  const decoded = decodeChunkedBody(body);
  return decoded === null ? text : decoded;
}

/**
 * Chunk sizes count octets, not UTF-16 code units, so this walks a Buffer --
 * one non-ASCII byte in a split payload would otherwise desync every later
 * size and hand back a silently truncated object.
 */
function decodeChunkedBody(body: string): string | null {
  let rest = Buffer.from(body, 'utf8');
  const parts: Buffer[] = [];
  const done = () =>
    parts.length === 0 ? null : Buffer.concat(parts).toString('utf8');
  while (rest.length > 0) {
    const lineEnd = rest.indexOf(CRLF);
    if (lineEnd < 0) return done();
    const sizeToken = rest.subarray(0, lineEnd).toString('utf8').trim();
    const size = parseInt(sizeToken.split(';', 1)[0], 16);
    if (!/^[0-9a-fA-F]+/.test(sizeToken) || Number.isNaN(size)) return done();
    rest = rest.subarray(lineEnd + 2);
    if (size === 0) return Buffer.concat(parts).toString('utf8');
    if (rest.length < size) return done();
    parts.push(rest.subarray(0, size));
    rest = rest.subarray(size);
    if (rest.subarray(0, 2).equals(CRLF)) rest = rest.subarray(2);
  }
  return done();
}

function redactToken(message: string, token: string): string {
  if (!token) return message;
  return message.split(token).join('[token]');
}

/** Unauthenticated probe used by mDNS confirmation — never sends a token. */
export async function probeThinginoOrigin(
  origin: string,
  fetchFn: CameraFetch = fetchDeviceUrl,
): Promise<boolean> {
  const url = new URL('/x/agent.cgi/api/v1/device', origin);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1_500);
  try {
    const response = await fetchFn(url, { signal: controller.signal });
    if (response.status === 404) return false;
    if (response.status === 401) {
      const type = response.headers.get('content-type') ?? '';
      return type.includes('json');
    }
    if (response.status === 200) {
      const body = await parseJsonBody(response);
      return isThinginoDevicePayload(body);
    }
    return false;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function isThinginoDevicePayload(payload: unknown): boolean {
  if (!isRecord(payload)) return false;
  return (
    typeof payload.hostname === 'string' ||
    typeof payload.api_version === 'string' ||
    typeof payload.apiVersion === 'string'
  );
}

export function originFromBonjour(service: {
  host?: string;
  port?: number;
  addresses?: string[];
}): string | null {
  const hostname = service.host?.replace(/\.$/, '') ?? '';
  const ipv4 = service.addresses?.find(isIpv4);
  const ipv6 = service.addresses?.find(isIpv6);
  const host = hostname || ipv4 || (ipv6 ? bracketIpv6(ipv6) : '');
  if (!host) return null;
  const port = service.port ?? 80;
  return port === 80 ? `http://${host}` : `http://${host}:${port}`;
}

function isIpv4(addr: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(addr);
}

function isIpv6(addr: string): boolean {
  return addr.includes(':');
}

function bracketIpv6(addr: string): string {
  const bare = addr.replace(/^\[|\]$/g, '');
  return `[${bare}]`;
}

export async function confirmThinginoCandidates<
  T extends { config: Record<string, unknown> },
>(candidates: T[], fetchFn: CameraFetch = fetchDeviceUrl): Promise<T[]> {
  /* Booleans through the await, not the candidates themselves: `Promise.all`
     resolves `T` to `Awaited<T>`, which for an unconstrained `T` it cannot
     prove is `T` again — so the filtered rows stopped matching the return
     type. Probing to a verdict and selecting on it keeps `T` untouched. */
  const reachable = await Promise.all(
    candidates.map(async (candidate) => {
      const origin = candidate.config.origin;
      if (typeof origin !== 'string') return false;
      return probeThinginoOrigin(origin, fetchFn);
    }),
  );
  return candidates.filter((_, index) => reachable[index]);
}
