import { format } from 'date-fns';

import { PETKIT_API_PATHS, PETKIT_BASE_URLS } from '../const/endpoints.ts';
import {
  DEFAULT_REGION,
  DEFAULT_TIMEZONE,
  MOBILE_APP_PROFILE,
} from '../const/headers.ts';
import {
  PetKitInvalidHttpResponseError,
  PetKitInvalidResponseFormatError,
  PetKitRegionalServerNotFoundError,
  PetKitSessionError,
  PetKitSessionExpiredError,
} from '../errors.ts';
import type { SkipItem, SkippedItem } from '../../responseShape.ts';
import {
  mergePetKitDeviceLists,
  readDeviceCatalog,
  readDeviceRoster,
  readFamilyList,
  type AccountData,
  type PetKitCloudDevice,
  type DeviceModelInfo,
  type Pet,
} from '../types/device.ts';
import {
  buildDeviceDetailRequest,
  buildFoodAddedRequest,
  type RefilledHoppers,
  buildFeederRecordsRequest,
  buildLitterRecordsRequest,
  buildPetOutGraphRequest,
} from '../devices/apiRoutes.ts';
import {
  readFeederDetail,
  readFeederRecords,
  type FeederDevice,
  type FeederRecords,
} from '../types/feeder.ts';
import { readIotConfig, type IotInfo } from '../types/iot.ts';
import {
  readLitterDetail,
  readLitterVisitRecords,
  readPetOutGraph,
  type LitterDevice,
  type LitterVisitRecord,
  type PetOutGraphEntry,
} from '../types/litter.ts';
import {
  buildLiveFeedRequest,
  readLiveFeed,
  type LiveFeed,
} from '../types/liveFeed.ts';
import { readRegionServers, type RegionServerGroup } from '../types/region.ts';
import {
  isSessionExpired,
  readSessionReply,
  type SessionInfo,
} from '../types/session.ts';
import { groupRegionServers, matchRegion } from '../utils/regionServers.ts';
import { PetKitRequest, requestLabel } from './PetKitRequest.ts';

export interface PetKitClientOptions {
  username: string;
  password: string;
  region?: string;
  timezone?: string;
  session?: SessionInfo | null;
  apiBaseUrl?: string;
  /** Where the region lookup and login start; PetKit's passport host unless set. */
  passportUrl?: string;
  fetchImpl?: typeof fetch;
  /** Told of each list item dropped for failing its check; the rest are read. */
  onItemSkipped?: (skipped: SkippedItem) => void;
}

export class PetKitClient {
  readonly username: string;
  private readonly password: string;
  private region: string;
  private readonly timezone: string;
  private readonly passportUrl: string;
  private session: SessionInfo | null;
  private readonly fetchImpl?: typeof fetch;
  private readonly onItemSkipped?: (skipped: SkippedItem) => void;
  private reauthInFlight: Promise<unknown> | null = null;

  accountData: AccountData[] = [];
  availableDeviceModels: DeviceModelInfo[] = [];

  private request: PetKitRequest;

  constructor(options: PetKitClientOptions) {
    this.username = options.username;
    this.password = options.password;
    this.region = (options.region ?? DEFAULT_REGION).trim().toLowerCase();
    this.timezone = (options.timezone ?? DEFAULT_TIMEZONE).trim();
    this.session = options.session ?? null;
    this.passportUrl = options.passportUrl ?? PETKIT_BASE_URLS.passport;
    this.fetchImpl = options.fetchImpl;
    this.onItemSkipped = options.onItemSkipped;
    this.request = new PetKitRequest({
      baseUrl: options.apiBaseUrl ?? this.passportUrl,
      timezone: this.timezone,
      fetchImpl: this.fetchImpl,
    });
  }

  getSession(): SessionInfo | null {
    return this.session;
  }

  getRegion(): string {
    return this.region;
  }

  getBaseUrl(): string {
    return this.request.baseUrl;
  }

  static async fetchRegionServers(options?: {
    timezone?: string;
    fetchImpl?: typeof fetch;
    passportUrl?: string;
  }): Promise<RegionServerGroup[]> {
    const request = new PetKitRequest({
      baseUrl: options?.passportUrl ?? PETKIT_BASE_URLS.passport,
      timezone: options?.timezone ?? DEFAULT_TIMEZONE,
      fetchImpl: options?.fetchImpl,
    });

    const response = await request.request({
      method: 'GET',
      url: PETKIT_API_PATHS.regionServers,
    });

    return groupRegionServers(
      readRegionServers(
        response,
        requestLabel('GET', PETKIT_API_PATHS.regionServers),
        () => {},
      ),
    );
  }

  async resolveBaseUrl(): Promise<void> {
    if (this.region === 'china' || this.region === 'cn') {
      this.request.baseUrl = PETKIT_BASE_URLS.china;
      return;
    }

    // The region-servers directory lives on the passport host, not on any
    // regional gateway. A client restored from a persisted session starts with
    // its regional api_base_url already set, so pin passport here — otherwise
    // this lookup hits {regionalGateway}/v1/regionservers and 404s on re-login.
    this.request.baseUrl = this.passportUrl;

    const response = await this.request.request({
      method: 'GET',
      url: PETKIT_API_PATHS.regionServers,
    });
    const regions = readRegionServers(
      response,
      requestLabel('GET', PETKIT_API_PATHS.regionServers),
      this.skipper('GET', PETKIT_API_PATHS.regionServers),
    );

    const match = matchRegion(regions, this.region);
    if (!match) {
      throw new PetKitRegionalServerNotFoundError(this.region);
    }

    this.region = match.countryId;
    this.request.baseUrl = match.gateway;
  }

  async requestLoginCode(): Promise<boolean> {
    const response = await this.request.request({
      method: 'GET',
      url: PETKIT_API_PATHS.loginCode,
      params: { username: this.username },
    });
    return Boolean(response);
  }

  async login(options?: { validCode?: string }): Promise<SessionInfo> {
    this.session = null;
    await this.resolveBaseUrl();

    const body = this.request.buildLoginBody({
      region: this.region,
      username: this.username,
      password: options?.validCode ? undefined : this.password,
      validCode: options?.validCode,
    });

    const response = await this.request.request({
      method: 'POST',
      url: PETKIT_API_PATHS.login,
      data: body,
    });

    this.session = readSessionReply(
      response,
      requestLabel('POST', PETKIT_API_PATHS.login),
    );
    return this.session;
  }

  async refreshSession(): Promise<SessionInfo> {
    const response = await this.request.request({
      method: 'POST',
      url: PETKIT_API_PATHS.refreshSession,
      data: { oldVersion: MOBILE_APP_PROFILE.version },
      headers: await this.getSessionHeaders(),
    });

    this.session = {
      ...readSessionReply(
        response,
        requestLabel('POST', PETKIT_API_PATHS.refreshSession),
      ),
      refreshedAt: new Date().toISOString(),
    };
    return this.session;
  }

  async ensureAuthenticated(): Promise<void> {
    if (this.session && !isSessionExpired(this.session)) return;
    await this.login();
  }

  async getSessionHeaders(): Promise<Record<string, string>> {
    await this.ensureAuthenticated();
    return this.sessionHeaders();
  }

  /** Build session headers from the current token without re-authenticating. */
  private sessionHeaders(): Record<string, string> {
    if (!this.session) {
      throw new PetKitSessionError('No session ID available');
    }

    return {
      'F-Session': this.session.id,
      'X-Session': this.session.id,
    };
  }

  /**
   * Force a fresh login, de-duplicating concurrent recovery attempts. PetKit
   * keeps only one active session per account, so two requests racing to
   * re-login would create two sessions that mutually invalidate each other —
   * single-flighting the login collapses them into one.
   */
  private async reauthenticate(): Promise<void> {
    this.reauthInFlight ??= this.login().finally(() => {
      this.reauthInFlight = null;
    });
    await this.reauthInFlight;
  }

  /**
   * Run a session-authenticated request, transparently recovering from a
   * session the server invalidated out-of-band. PetKit allows a single active
   * session per account, so a login elsewhere (e.g. the user's phone) silently
   * kills ours; the next call then fails with code 5 → PetKitSessionExpiredError
   * even though our local clock still considers the session valid, so
   * ensureAuthenticated() can't pre-empt it. Mirror SurePet's 401 recovery: on
   * that error, force a fresh login and retry once.
   */
  private async authenticatedRequest(options: {
    method: 'GET' | 'POST';
    url: string;
    params?: Record<string, string | number> | string;
    data?: Record<string, string> | URLSearchParams | string;
  }): Promise<unknown> {
    try {
      return await this.request.request({
        ...options,
        headers: await this.getSessionHeaders(),
      });
    } catch (error) {
      if (!(error instanceof PetKitSessionExpiredError)) throw error;
      // reauthenticate() has just refreshed the token; build headers directly
      // rather than via getSessionHeaders() so we don't re-run the local
      // expiry check (and risk a redundant second login) on the retry.
      await this.reauthenticate();
      return this.request.request({
        ...options,
        headers: this.sessionHeaders(),
      });
    }
  }

  async getIotMqttConfig(): Promise<IotInfo> {
    const paths = [
      PETKIT_API_PATHS.iotDeviceInfoV2,
      PETKIT_API_PATHS.iotDeviceInfo,
    ];

    let lastError: unknown;
    for (const path of paths) {
      try {
        const response = await this.authenticatedRequest({
          method: 'GET',
          url: path,
        });
        const config = readIotConfig(response, requestLabel('GET', path));
        if (config) return config;
      } catch (error) {
        if (!isUnservedEndpoint(error)) throw error;
        lastError = error;
      }
    }

    const error = new PetKitSessionError(
      'No IoT MQTT configuration available from any endpoint',
    );
    // Preserve the underlying auth/session/HTTP failure for diagnostics instead
    // of masking it behind the generic message.
    if (lastError !== undefined) {
      error.cause = lastError;
    }
    throw error;
  }

  async getAccountData(): Promise<AccountData[]> {
    const response = await this.authenticatedRequest({
      method: 'GET',
      url: PETKIT_API_PATHS.familyList,
    });

    const families = readFamilyList(
      response,
      requestLabel('GET', PETKIT_API_PATHS.familyList),
      this.skipper('GET', PETKIT_API_PATHS.familyList),
    );

    this.accountData = await Promise.all(
      families.map(async (family) => ({
        ...family,
        deviceList: mergePetKitDeviceLists(
          family.deviceList,
          await this.fetchDeviceRoster(family.groupId),
        ),
      })),
    );
    return this.accountData;
  }

  /**
   * `group/family/list` omits some owned devices (notably fountains) and never
   * lists hardware shared into the account. The roster endpoint is the
   * completeness source; family rows win on overlap for richer metadata.
   */
  private async fetchDeviceRoster(
    groupId: number | null,
  ): Promise<PetKitCloudDevice[]> {
    if (groupId == null) return [];

    const day = format(new Date(), 'yyyyMMdd');
    try {
      return await this.readRoster(
        'POST',
        PETKIT_API_PATHS.deviceRoster,
        groupId,
        `day=${day}&groupId=${groupId}`,
      );
    } catch (error) {
      if (!isUnservedEndpoint(error)) throw error;
    }

    try {
      return await this.readRoster(
        'GET',
        PETKIT_API_PATHS.deviceRosterLegacy,
        groupId,
      );
    } catch (error) {
      if (!isUnservedEndpoint(error)) throw error;
      return [];
    }
  }

  private async readRoster(
    method: 'GET' | 'POST',
    path: string,
    groupId: number,
    data?: string,
  ): Promise<PetKitCloudDevice[]> {
    const response = await this.authenticatedRequest({
      method,
      url: path,
      data,
    });
    return readDeviceRoster(
      response,
      requestLabel(method, path),
      groupId,
      this.skipper(method, path),
    );
  }

  async getDeviceModels(): Promise<DeviceModelInfo[]> {
    const response = await this.authenticatedRequest({
      method: 'GET',
      url: PETKIT_API_PATHS.deviceCatalog,
    });

    this.availableDeviceModels = readDeviceCatalog(
      response,
      requestLabel('GET', PETKIT_API_PATHS.deviceCatalog),
      this.skipper('GET', PETKIT_API_PATHS.deviceCatalog),
    );
    return this.availableDeviceModels;
  }

  listDevices(): PetKitCloudDevice[] {
    return this.accountData.flatMap((account) => account.deviceList);
  }

  listPets(): Pet[] {
    return this.accountData.flatMap((account) => account.petList);
  }

  async getLiveFeed(device: PetKitCloudDevice): Promise<LiveFeed | null> {
    const { path, params } = buildLiveFeedRequest(device);
    const response = await this.authenticatedRequest({
      method: 'GET',
      url: path,
      params,
    });

    if (response == null) return null;
    return readLiveFeed(response, requestLabel('GET', path));
  }

  private async fetchDeviceResource(request: {
    method: 'GET' | 'POST';
    path: string;
    params?: Record<string, string | number>;
  }): Promise<unknown> {
    return this.authenticatedRequest({
      method: request.method,
      url: request.path,
      params: request.params,
    });
  }

  async getFeeder(device: PetKitCloudDevice): Promise<FeederDevice> {
    const request = buildDeviceDetailRequest(device);
    return readFeederDetail(
      await this.fetchDeviceResource(request),
      requestLabel(request.method, request.path),
      device.deviceId,
    );
  }

  /** Tells a feeder the named hoppers were refilled; the cloud answers with no data. */
  async markFoodAdded(
    device: PetKitCloudDevice,
    hoppers: RefilledHoppers,
  ): Promise<void> {
    await this.fetchDeviceResource(buildFoodAddedRequest(device, hoppers));
  }

  async getLitter(device: PetKitCloudDevice): Promise<LitterDevice> {
    const request = buildDeviceDetailRequest(device);
    return readLitterDetail(
      await this.fetchDeviceResource(request),
      requestLabel(request.method, request.path),
      device.deviceId,
    );
  }

  async getFeederRecords(
    device: PetKitCloudDevice,
    day?: string,
  ): Promise<FeederRecords> {
    const request = buildFeederRecordsRequest(device, day);
    return readFeederRecords(
      await this.fetchDeviceResource(request),
      requestLabel(request.method, request.path),
      this.skipper(request.method, request.path),
      { deviceType: device.deviceType, timeZone: this.timezone },
    );
  }

  async getLitterVisitRecords(
    device: PetKitCloudDevice,
  ): Promise<LitterVisitRecord[]> {
    const request = buildLitterRecordsRequest(device);
    return readLitterVisitRecords(
      await this.fetchDeviceResource(request),
      requestLabel(request.method, request.path),
      this.skipper(request.method, request.path),
    );
  }

  async getLitterPetOutGraph(
    device: PetKitCloudDevice,
  ): Promise<PetOutGraphEntry[]> {
    const request = buildPetOutGraphRequest(device);
    return readPetOutGraph(
      await this.fetchDeviceResource(request),
      requestLabel(request.method, request.path),
      this.skipper(request.method, request.path),
    );
  }

  /** Reports a dropped list item, naming the request it came from. */
  private skipper(method: string, path: string): SkipItem {
    return (at, detail) =>
      this.onItemSkipped?.({
        request: requestLabel(method, path),
        path: at,
        detail,
      });
  }
}

/**
 * An optional endpoint the cloud does not serve for this account: it answered
 * an HTTP error status or an error code, so the caller falls back to the next
 * source. A reply of the wrong shape, an expired session, a failed re-login or
 * a network failure is not this, and propagates.
 */
function isUnservedEndpoint(error: unknown): boolean {
  return (
    error instanceof PetKitInvalidHttpResponseError ||
    error instanceof PetKitInvalidResponseFormatError
  );
}
