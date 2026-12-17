// Upstream: jjjonesjr33/petlibro api.py at 132e68d22898467b6b7da9db46e1d8da056a0d31.

import { createHash, randomUUID } from 'node:crypto';
import type { PetLibroRegion } from 'shared';

import {
  delay,
  parseRetryAfter,
  ProviderPermanentError,
} from '../../providerFailure.ts';
import {
  PETLIBRO_APP_ID,
  PETLIBRO_APP_SN,
  PETLIBRO_APP_VERSION,
  PETLIBRO_DISPENSE_RECORD_TYPE,
  PETLIBRO_DESICCANT_RESET_TIMEOUT_MS,
  PETLIBRO_REQUEST_TIMEOUT_MS,
  PETLIBRO_RETRY_BASE_DELAY_MS,
  PETLIBRO_RETRY_MAX_ATTEMPTS,
  PETLIBRO_RETRY_MAX_DELAY_MS,
  PETLIBRO_RETRYABLE_STATUSES,
  PETLIBRO_WORK_RECORD_PAGE_SIZE,
  PetLibroCode,
  petLibroApiHost,
} from './constants.ts';
import type {
  PetLibroCloudDevice,
  PetLibroCloudPet,
  PetLibroDataRealInfo,
  PetLibroEnvelope,
  PetLibroRealInfo,
  PetLibroWorkRecord,
} from './petlibroSchemas.ts';
import {
  keepValidItems,
  requireShape,
  validItem,
  type ResponseCheck,
  type SkipItem,
  type SkippedItem,
} from '../../../../lib/responseShape.ts';
import {
  CloudDeviceCheck,
  CommandResponseCheck,
  CloudPetCheck,
  ResponseEnvelopeCheck,
  ListResponseCheck,
  DataRealInfoResponseCheck,
  LoginResponseCheck,
  PetListResponseCheck,
  RealInfoResponseCheck,
  WorkRecordCheck,
  WorkRecordDayCheck,
} from './responseChecks.ts';

export class PetLibroClientError extends Error {
  readonly status?: number;
  /** The envelope's `code`, when the cloud answered with one. */
  readonly code?: number;
  readonly retryAfterMs?: number;

  constructor(
    message: string,
    details: { status?: number; code?: number; retryAfterMs?: number } = {},
  ) {
    super(message);
    this.name = 'PetLibroClientError';
    this.status = details.status;
    this.code = details.code;
    this.retryAfterMs = details.retryAfterMs;
  }
}

/** The cloud stores an MD5 of the password, so that is what login sends. */
function hashPetLibroPassword(password: string): string {
  return createHash('md5').update(password, 'utf8').digest('hex');
}

export interface PetLibroClientOptions {
  email: string;
  password: string;
  region: PetLibroRegion;
  timeZone: string;
  token?: string;
  /** Called with every token a login mints, so it can be persisted. */
  onToken?: (token: string) => Promise<void> | void;
  /** Called once for each list item dropped because it failed its check. */
  onItemSkipped?: (skipped: SkippedItem) => void;
  /** First backoff step; tests shorten it. */
  retryBaseDelayMs?: number;
}

interface WorkRecordPage {
  records: PetLibroWorkRecord[];
  /** Records the cloud sent, valid or not: what decides whether the page was full. */
  sentCount: number;
}

export class PetLibroClient {
  private readonly baseUrl: string;
  private readonly options: PetLibroClientOptions;
  private token?: string;

  constructor(options: PetLibroClientOptions) {
    this.baseUrl = petLibroApiHost(options.region);
    this.options = options;
    this.token = options.token;
  }

  getToken(): string | undefined {
    return this.token;
  }

  /**
   * Mints a token. A login displaces every other session on the account, the
   * phone app's included, so callers reuse a stored token and only come here
   * when they have none or the cloud has stopped accepting it.
   */
  async login(): Promise<string> {
    const envelope = await this.post('/member/auth/login', {
      appId: PETLIBRO_APP_ID,
      appSn: PETLIBRO_APP_SN,
      country: this.options.region,
      email: this.options.email,
      password: hashPetLibroPassword(this.options.password),
      phoneBrand: '',
      phoneSystemVersion: '',
      timezone: this.options.timeZone,
      thirdId: null,
      type: null,
    });

    if (envelope.code === PetLibroCode.ILLEGAL_PASSWORD) {
      throw new ProviderPermanentError(
        `PetLibro rejected the login (${envelope.code})`,
      );
    }
    if (envelope.code !== PetLibroCode.OK) {
      throw new PetLibroClientError(
        `PetLibro login failed: ${envelope.msg ?? envelope.code}`,
        { code: envelope.code },
      );
    }

    const data = requireShape(
      LoginResponseCheck,
      envelope.data,
      'PetLibro POST /member/auth/login',
      '/data',
    );

    this.token = data.token;
    await this.options.onToken?.(data.token);
    return data.token;
  }

  async listDevices(): Promise<PetLibroCloudDevice[]> {
    const path = '/device/device/list';
    const data = await this.call(path, {}, ListResponseCheck);
    return keepValidItems(
      CloudDeviceCheck,
      data ?? [],
      '/data',
      this.skipper(path),
    );
  }

  /** The device's live state; only `online` is read so far. */
  async realInfo(deviceSn: string): Promise<PetLibroRealInfo> {
    const data = await this.call(
      '/device/device/realInfo',
      { id: deviceSn, deviceSn },
      RealInfoResponseCheck,
    );
    return data ?? {};
  }

  /**
   * The device's data-side live state. A model the endpoint answers with an
   * error code has no ratio; a failed request still fails the poll, so a
   * dispense is not converted at the nominal portion over a network error.
   */
  async dataRealInfo(deviceSn: string): Promise<PetLibroDataRealInfo> {
    try {
      const data = await this.call(
        '/data/data/realInfo',
        { id: deviceSn, deviceSn },
        DataRealInfoResponseCheck,
      );
      return data ?? {};
    } catch (error) {
      if (error instanceof PetLibroClientError && error.code != null) return {};
      throw error;
    }
  }

  /** Dispenses `portions` now (PETLIBRO API specification, `manualFeeding`). */
  async manualFeeding(deviceSn: string, portions: number): Promise<void> {
    await this.call(
      '/device/device/manualFeeding',
      { deviceSn, grainNum: portions },
      CommandResponseCheck,
    );
  }

  /** Starts the desiccant countdown again (PETLIBRO API specification, `desiccantReset`). */
  async resetDesiccant(deviceSn: string): Promise<void> {
    await this.call(
      '/device/device/desiccantReset',
      {
        deviceSn,
        requestId: randomUUID(),
        timeout: PETLIBRO_DESICCANT_RESET_TIMEOUT_MS,
      },
      CommandResponseCheck,
    );
  }

  /** Zeroes a single bowl's scale (PETLIBRO API specification, `bowlWeightClear`). */
  async clearBowlWeight(deviceSn: string): Promise<void> {
    await this.call(
      '/device/device/bowlWeightClear',
      { deviceSn, bowl: 'SINGLE' },
      CommandResponseCheck,
    );
  }

  async listPets(): Promise<PetLibroCloudPet[]> {
    const path = '/member/pet/list';
    const data = await this.call(path, {}, PetListResponseCheck);
    return keepValidItems(
      CloudPetCheck,
      data?.petList ?? [],
      '/data/petList',
      this.skipper(path),
    );
  }

  /**
   * Every dispense a device filed between two instants, inclusive, newest
   * first. The endpoint takes a page size but no page cursor, so a full page
   * is followed by the same window ending just before its oldest record.
   */
  async dispensesBetween(
    deviceSn: string,
    startTime: number,
    endTime: number,
  ): Promise<PetLibroWorkRecord[]> {
    const all: PetLibroWorkRecord[] = [];
    let end = endTime;

    while (end >= startTime) {
      const page = await this.workRecordPage(deviceSn, startTime, end);
      all.push(...page.records);
      if (page.sentCount < PETLIBRO_WORK_RECORD_PAGE_SIZE) break;

      const times = page.records.map((record) => record.recordTime);
      const oldest = times.length > 0 ? Math.min(...times) : undefined;
      // A full page whose oldest record does not move the window back would be
      // fetched forever; stopping quietly would read as the end of history.
      if (oldest === undefined || oldest > end) {
        throw new PetLibroClientError(
          `PetLibro work records for ${deviceSn} did not page past ${end}`,
        );
      }
      end = oldest - 1;
    }

    return all;
  }

  /**
   * One window of work records, flattened out of the day buckets they come in.
   * The cloud counts `size` in records, not day buckets: the captured app
   * request asked for 5 and got five records in one bucket. A day and a record
   * are each an item: a bad one is skipped, and still counts towards the page
   * being full.
   */
  private async workRecordPage(
    deviceSn: string,
    startTime: number,
    endTime: number,
  ): Promise<WorkRecordPage> {
    const path = '/device/workRecord/list';
    const data = await this.call(
      path,
      {
        deviceSn,
        startTime,
        endTime,
        size: PETLIBRO_WORK_RECORD_PAGE_SIZE,
        type: [PETLIBRO_DISPENSE_RECORD_TYPE],
      },
      ListResponseCheck,
    );

    const skip = this.skipper(path);
    const days = data ?? [];
    let sentRecords = 0;
    const records: PetLibroWorkRecord[] = [];
    for (const [index, day] of days.entries()) {
      const valid = validItem(WorkRecordDayCheck, day, `/data/${index}`, skip);
      if (!valid) continue;
      const sent = valid.workRecords ?? [];
      sentRecords += sent.length;
      records.push(
        ...keepValidItems(
          WorkRecordCheck,
          sent,
          `/data/${index}/workRecords`,
          skip,
        ),
      );
    }

    return {
      records,
      sentCount: sentRecords,
    };
  }

  /** Reports a dropped item, naming the request it came from. */
  private skipper(path: string): SkipItem {
    return (at, detail) =>
      this.options.onItemSkipped?.({
        request: `PetLibro POST ${path}`,
        path: at,
        detail,
      });
  }

  /**
   * One authenticated call, answering the payload once it passes `check`; one
   * that does not throws `ResponseShapeError`. A token the cloud no
   * longer accepts is replaced by one login and the call is sent again; a
   * second refusal is an error rather than another login.
   */
  private async call<T>(
    path: string,
    body: object,
    check: ResponseCheck<T>,
  ): Promise<T> {
    if (!this.token) await this.login();

    let envelope = await this.post(path, body);
    if (envelope.code === PetLibroCode.NOT_YET_LOGIN) {
      this.token = undefined;
      await this.login();
      envelope = await this.post(path, body);
    }

    if (envelope.code === PetLibroCode.ILLEGAL_PASSWORD) {
      throw new ProviderPermanentError(
        `PetLibro rejected the credentials (${envelope.code})`,
      );
    }
    if (envelope.code !== PetLibroCode.OK) {
      throw new PetLibroClientError(
        `PetLibro ${path} failed: ${envelope.msg ?? envelope.code}`,
        { code: envelope.code },
      );
    }
    return requireShape(
      check,
      envelope.data ?? null,
      `PetLibro POST ${path}`,
      '/data',
    );
  }

  /** One POST, retried while the server is failing or asking us to wait. */
  private async post(path: string, body: object): Promise<PetLibroEnvelope> {
    const baseDelay =
      this.options.retryBaseDelayMs ?? PETLIBRO_RETRY_BASE_DELAY_MS;

    for (let attempt = 1; ; attempt++) {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(PETLIBRO_REQUEST_TIMEOUT_MS),
      });

      if (PETLIBRO_RETRYABLE_STATUSES.has(response.status)) {
        const retryAfterMs = parseRetryAfter(
          response.headers.get('retry-after'),
          PETLIBRO_RETRY_MAX_DELAY_MS,
        );
        await response.body?.cancel().catch(() => {});
        if (attempt >= PETLIBRO_RETRY_MAX_ATTEMPTS) {
          throw new PetLibroClientError(
            `PetLibro ${path} failed (${response.status}) after ${attempt} attempts`,
            { status: response.status, retryAfterMs },
          );
        }
        await delay(
          retryAfterMs ??
            Math.min(
              baseDelay * 2 ** (attempt - 1),
              PETLIBRO_RETRY_MAX_DELAY_MS,
            ),
        );
        continue;
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new PetLibroClientError(
          `PetLibro ${path} failed (${response.status})`,
          { status: response.status },
        );
      }

      const json: unknown = await response.json().catch(() => undefined);
      if (json === undefined) {
        const status = response.status;
        throw new PetLibroClientError(
          `PetLibro ${path} answered without JSON`,
          { status },
        );
      }
      return requireShape(ResponseEnvelopeCheck, json, `PetLibro POST ${path}`);
    }
  }

  private headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      source: 'ANDROID',
      language: 'EN',
      timezone: this.options.timeZone,
      version: PETLIBRO_APP_VERSION,
      ...(this.token ? { token: this.token } : {}),
    };
  }
}
