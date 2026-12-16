import { createHash } from 'node:crypto';

import { isRecord } from 'shared';

import { ResponseShapeError } from '../../responseShape.ts';
import {
  DEFAULT_HTTP_HEADERS,
  MOBILE_APP_PROFILE,
  REQUEST_TIMEOUT_MS,
} from '../const/headers.ts';
import {
  PetKitAuthenticationError,
  PetKitAuthenticationUnregisteredEmailError,
  PetKitDeviceNotFoundError,
  PetKitConnectionError,
  PetKitError,
  PetKitInvalidHttpResponseError,
  PetKitInvalidResponseFormatError,
  PetKitServerBusyError,
  PetKitSessionExpiredError,
  PetKitTimeoutError,
} from '../errors.ts';
import { getTimezoneOffsetHours } from '../utils/timezone.ts';

type RequestMethod = 'GET' | 'POST';

const API_RESULT_FIELD = 'result';
const API_ERROR_FIELD = 'error';

export interface PetKitRequestOptions {
  baseUrl: string;
  timezone: string;
  fetchImpl?: typeof fetch;
  maxAttempts?: number;
  retryBaseDelayMs?: number;
  retryMaxDelayMs?: number;
  sleepImpl?: (ms: number) => Promise<void>;
}

/** How a reply's request is named in shape errors and skip reports. */
export function requestLabel(method: string, path: string): string {
  return `PetKit ${method} ${path}`;
}

/**
 * PetKit's login endpoint expects the `client` field as a single-quoted
 * pseudo-object string — not JSON.
 */
function serializeLoginClientField(values: Record<string, string>): string {
  const entries = Object.entries(values).map(
    ([key, value]) => `'${key}': '${value}'`,
  );
  return `{${entries.join(', ')}}`;
}

function md5Hex(value: string): string {
  return createHash('md5').update(value, 'utf8').digest('hex');
}

/**
 * Classify a raw fetch/network rejection. `AbortSignal.timeout` rejects with a
 * `TimeoutError` (and manual aborts with `AbortError`) — treat those as
 * timeouts; everything else (DNS, connection refused, …) is a connection error.
 * Both are retryable, but the distinction is preserved for diagnostics.
 */
function classifyNetworkError(error: unknown, requestUrl: string): PetKitError {
  const message =
    error instanceof Error ? error.message : 'Unknown network error';
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError') {
    return new PetKitTimeoutError(
      `Request to ${requestUrl} timed out: ${message}`,
    );
  }
  return new PetKitConnectionError(
    `Request to ${requestUrl} failed: ${message}`,
  );
}

function encodeFormBody(
  data: Record<string, string> | URLSearchParams | string,
): string {
  if (typeof data === 'string') return data;
  if (data instanceof URLSearchParams) return data.toString();
  return new URLSearchParams(data).toString();
}

export class PetKitRequest {
  private readonly fetchImpl: typeof fetch;
  private readonly timezone: string;
  private readonly maxAttempts: number;
  private readonly retryBaseDelayMs: number;
  private readonly retryMaxDelayMs: number;
  private readonly sleepImpl: (ms: number) => Promise<void>;
  private baseHeaders: Record<string, string> | null = null;

  baseUrl: string;

  constructor(options: PetKitRequestOptions) {
    this.baseUrl = options.baseUrl;
    this.timezone = options.timezone;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.maxAttempts = options.maxAttempts ?? 5;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? 1000;
    this.retryMaxDelayMs = options.retryMaxDelayMs ?? 16000;
    this.sleepImpl =
      options.sleepImpl ??
      ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  private clientInfoForLogin(): Record<string, string> {
    return {
      locale: MOBILE_APP_PROFILE.locale,
      name: MOBILE_APP_PROFILE.name,
      osVersion: MOBILE_APP_PROFILE.osVersion,
      phoneBrand: MOBILE_APP_PROFILE.phoneBrand,
      platform: MOBILE_APP_PROFILE.platform,
      source: MOBILE_APP_PROFILE.source,
      version: MOBILE_APP_PROFILE.version,
      timezoneId: this.timezone,
      timezone: getTimezoneOffsetHours(this.timezone),
    };
  }

  buildLoginBody(options: {
    region: string;
    username: string;
    password?: string;
    validCode?: string;
  }): Record<string, string> {
    const body: Record<string, string> = {
      oldVersion: MOBILE_APP_PROFILE.version,
      client: serializeLoginClientField(this.clientInfoForLogin()),
      encrypt: '1',
      region: options.region,
      username: options.username,
    };

    if (options.validCode) {
      body.validCode = options.validCode;
    } else if (options.password) {
      body.password = md5Hex(options.password);
    }

    return body;
  }

  private ensureBaseHeaders(): Record<string, string> {
    if (this.baseHeaders) return this.baseHeaders;

    this.baseHeaders = {
      Accept: DEFAULT_HTTP_HEADERS.accept,
      'Accept-Language': DEFAULT_HTTP_HEADERS.acceptLanguage,
      'Accept-Encoding': DEFAULT_HTTP_HEADERS.acceptEncoding,
      'Content-Type': DEFAULT_HTTP_HEADERS.contentType,
      'User-Agent': DEFAULT_HTTP_HEADERS.userAgent,
      'X-Img-Version': DEFAULT_HTTP_HEADERS.imgVersion,
      'X-Locale': DEFAULT_HTTP_HEADERS.locale,
      'X-Client': DEFAULT_HTTP_HEADERS.client,
      'X-Hour': DEFAULT_HTTP_HEADERS.hour,
      'X-TimezoneId': this.timezone,
      'X-Api-Version': DEFAULT_HTTP_HEADERS.apiVersion,
      'X-Timezone': getTimezoneOffsetHours(this.timezone),
    };

    return this.baseHeaders;
  }

  /** The envelope's `result`, unchecked: each caller checks it against its own schema. */
  async request(options: {
    method: RequestMethod;
    url: string;
    fullUrl?: boolean;
    params?: Record<string, string | number> | string;
    data?: Record<string, string> | URLSearchParams | string;
    headers?: Record<string, string>;
  }): Promise<unknown> {
    const baseHeaders = this.ensureBaseHeaders();
    const headers = { ...baseHeaders, ...(options.headers ?? {}) };

    let requestUrl = options.fullUrl
      ? options.url
      : `${this.baseUrl.replace(/\/$/, '')}/${options.url.replace(/^\//, '')}`;

    if (options.params) {
      const search =
        typeof options.params === 'string'
          ? options.params
          : new URLSearchParams(
              Object.entries(options.params).map(([key, value]) => [
                key,
                String(value),
              ]),
            ).toString();
      requestUrl = `${requestUrl}?${search}`;
    }

    let body: string | undefined;
    if (options.data != null) {
      body = encodeFormBody(options.data);
    }

    for (let attempt = 1; ; attempt += 1) {
      try {
        const response = await this.fetchImpl(requestUrl, {
          method: options.method,
          headers,
          body,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });

        return await this.handleResponse(
          response,
          requestUrl,
          requestLabel(options.method, options.url),
        );
      } catch (error) {
        if (error instanceof ResponseShapeError) throw error;
        const normalized =
          error instanceof PetKitError
            ? error
            : classifyNetworkError(error, requestUrl);

        // Retry transient failures only — server-busy (API code 1 / HTTP
        // 502-504) and network/timeout errors — mirroring upstream's
        // retry(ServerBusy | ClientConnectorError, stop_after_attempt(5),
        // wait_exponential(min=1, max=16)).
        const retryable =
          normalized instanceof PetKitServerBusyError ||
          normalized instanceof PetKitTimeoutError ||
          normalized instanceof PetKitConnectionError;

        if (!retryable || attempt >= this.maxAttempts) {
          throw normalized;
        }

        const delay = Math.min(
          this.retryMaxDelayMs,
          this.retryBaseDelayMs * 2 ** (attempt - 1),
        );
        await this.sleepImpl(delay);
      }
    }
  }

  private async handleResponse(
    response: Response,
    requestUrl: string,
    label: string,
  ): Promise<unknown> {
    if (!response.ok) {
      if ([502, 503, 504].includes(response.status)) {
        throw new PetKitServerBusyError(
          `Server temporary error ${response.status} on ${requestUrl}`,
        );
      }
      throw new PetKitInvalidHttpResponseError(
        `Request failed with status code ${response.status}`,
        response.status,
      );
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) {
      throw new ResponseShapeError(
        label,
        '',
        `${contentType || 'no content type'} instead of JSON`,
      );
    }

    let responseJson: unknown;
    try {
      responseJson = await response.json();
    } catch {
      throw new PetKitInvalidResponseFormatError(
        'Response is not in JSON format',
      );
    }

    if (!isRecord(responseJson)) {
      throw new PetKitInvalidResponseFormatError('Unexpected response format');
    }

    if (API_ERROR_FIELD in responseJson) {
      const errorPayload = responseJson[API_ERROR_FIELD];
      const errorRecord = isRecord(errorPayload) ? errorPayload : {};
      const errorCode = Number(errorRecord.code ?? 0);
      const errorMessage = String(errorRecord.msg ?? 'Unknown error');

      switch (errorCode) {
        case 1:
          throw new PetKitServerBusyError(`Server busy: ${errorMessage}`);
        case 5:
          throw new PetKitSessionExpiredError(
            `Session expired: ${errorMessage}`,
          );
        case 122:
          throw new PetKitAuthenticationError(
            `Authentication failed: ${errorMessage}`,
          );
        case 125:
          throw new PetKitAuthenticationUnregisteredEmailError();
        case 703:
          throw new PetKitDeviceNotFoundError(
            `Device not found: ${errorMessage}, url: ${requestUrl}`,
          );
        default:
          throw new PetKitInvalidResponseFormatError(
            `Request failed code: ${errorCode}, details: ${errorMessage}, url: ${requestUrl}`,
          );
      }
    }

    if (API_RESULT_FIELD in responseJson) {
      return responseJson[API_RESULT_FIELD];
    }

    throw new PetKitInvalidResponseFormatError('Unexpected response format');
  }
}
