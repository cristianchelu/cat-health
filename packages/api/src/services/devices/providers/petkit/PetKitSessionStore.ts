import type {
  PetKitAccountConfig,
  PetKitRuntimeState,
  PetKitSyncConfig,
} from 'shared';
import { PetKitClient } from '../../../../lib/petkit/index.ts';
import type { SessionInfo } from '../../../../lib/petkit/types/session.ts';
import type { SkippedItem } from '../../../../lib/responseShape.ts';
import type { ProviderDeps } from '../../types.ts';
import { parseAccountConfig, parseRuntimeState } from './accountState.ts';
import { petKitPassportOverride } from './constants.ts';

function buildRestoredSession(runtime: PetKitRuntimeState): SessionInfo | null {
  if (
    !runtime.session_id ||
    !runtime.session_user_id ||
    !runtime.session_created_at ||
    runtime.session_expires_in == null
  ) {
    return null;
  }

  return {
    id: runtime.session_id,
    userId: runtime.session_user_id,
    expiresIn: runtime.session_expires_in,
    createdAt: runtime.session_created_at,
    region: runtime.region ?? null,
  };
}

export interface PetKitSessionStoreOptions {
  db: ProviderDeps['db'];
  accountId: number;
  config: unknown;
  runtimeState: unknown;
  clientOverride?: PetKitClient;
  /** Told of each list item the client drops for failing its check. */
  onItemSkipped?: (skipped: SkippedItem) => void;
}

/**
 * Owns one PetKit account's authenticated client plus the runtime-state JSON
 * blob: lazy login/session-restore, session-token sync-back, pet-link reloads,
 * and sync-cursor persistence. Config is user-owned and is never written here.
 */
export class PetKitSessionStore {
  private readonly onItemSkipped?: (skipped: SkippedItem) => void;
  private readonly db: ProviderDeps['db'];
  private readonly accountId: number;
  private readonly clientOverride?: PetKitClient;
  private config: PetKitAccountConfig;
  private runtime: PetKitRuntimeState;
  private client: PetKitClient | null = null;
  /**
   * Set by `retire()`. A manager is replaced (not just stopped) whenever the
   * account config is edited: the route writes the reconciled `runtime_state`
   * and then `initializeAccount` swaps in a fresh manager. Clearing timers
   * cannot cancel a persist already awaiting the database, and when that call
   * resumed it would write this instance's stale in-memory session over the
   * reconciled row. Once retired, this instance must never persist again.
   */
  private retired = false;

  constructor(options: PetKitSessionStoreOptions) {
    this.db = options.db;
    this.accountId = options.accountId;
    this.clientOverride = options.clientOverride;
    this.onItemSkipped = options.onItemSkipped;
    this.config = parseAccountConfig(options.config);
    this.runtime = parseRuntimeState(options.runtimeState);
  }

  getConfig(): PetKitAccountConfig {
    return this.config;
  }

  getSync(): PetKitSyncConfig | undefined {
    return this.runtime.sync;
  }

  /** Drop the cached client and refuse further writes (e.g. on shutdown). */
  retire(): void {
    this.retired = true;
    this.client = null;
  }

  async ensureClient(): Promise<PetKitClient> {
    if (!this.client) {
      // A stored session names a gateway of the cloud it came from, so a
      // redirected install logs in afresh rather than reach that gateway.
      const passportUrl = petKitPassportOverride();
      this.client =
        this.clientOverride ??
        new PetKitClient({
          username: this.config.username,
          password: this.config.password,
          region: this.runtime.region,
          timezone: this.runtime.timezone,
          apiBaseUrl: passportUrl ? undefined : this.runtime.api_base_url,
          session: passportUrl ? null : buildRestoredSession(this.runtime),
          passportUrl,
          onItemSkipped: this.onItemSkipped,
        });
    }

    await this.client.ensureAuthenticated();
    await this.syncSessionToRuntime();
    return this.client;
  }

  async reloadPetLinksFromDb(): Promise<void> {
    const row = await this.db
      .selectFrom('provider_account')
      .select('config')
      .where('id', '=', this.accountId)
      .executeTakeFirst();

    if (!row) return;

    const dbConfig = parseAccountConfig(row.config);
    if (dbConfig.pet_links !== undefined) {
      this.config.pet_links = dbConfig.pet_links;
    }
  }

  /** Persist an advanced per-device sync cursor into runtime state. */
  async persistCursor(
    kind: 'litter' | 'feed',
    externalId: string,
    next: number,
  ): Promise<void> {
    const sync = this.runtime.sync ?? {};
    const field = kind === 'litter' ? 'litter_cursors' : 'feed_cursors';
    this.runtime = {
      ...this.runtime,
      sync: {
        ...sync,
        [field]: { ...(sync[field] ?? {}), [externalId]: next },
      },
    };
    await this.persistRuntimeState();
  }

  private async syncSessionToRuntime(): Promise<void> {
    if (!this.client) return;

    const session = this.client.getSession();
    if (!session) return;

    const nextRuntime: PetKitRuntimeState = {
      ...this.runtime,
      session_id: session.id,
      session_user_id: session.userId,
      session_expires_in: session.expiresIn,
      session_created_at: session.createdAt,
      api_base_url: this.client.getBaseUrl(),
      region: this.client.getRegion(),
    };

    const unchanged =
      nextRuntime.session_id === this.runtime.session_id &&
      nextRuntime.session_user_id === this.runtime.session_user_id &&
      nextRuntime.session_expires_in === this.runtime.session_expires_in &&
      nextRuntime.session_created_at === this.runtime.session_created_at &&
      nextRuntime.api_base_url === this.runtime.api_base_url &&
      nextRuntime.region === this.runtime.region;

    if (unchanged) return;

    this.runtime = nextRuntime;
    await this.persistRuntimeState();
  }

  /**
   * Writes only `runtime_state`. `config` is user-owned and must never be
   * touched here — that separation is what lets a background token refresh and
   * a concurrent user edit coexist without either clobbering the other.
   *
   * `updated_at` is deliberately not bumped: a token refresh is not a user-
   * visible modification of the account.
   */
  private async persistRuntimeState(): Promise<void> {
    if (this.retired) return;

    const runtime_state = { ...this.runtime };
    await this.db
      .updateTable('provider_account')
      .set({ runtime_state })
      .where('id', '=', this.accountId)
      .execute();
  }
}
