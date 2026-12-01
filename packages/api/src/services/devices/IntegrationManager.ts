import type { Kysely } from 'kysely';
import { isRecord, type ProviderAccountHealthDTO } from 'shared';
import { MediaManager } from '../media/MediaManager.ts';
import type { Database } from '../../database/index.ts';
import type { Device } from '../../database/types/DeviceTable.ts';
import type { ProviderAccount } from '../../database/types/ProviderAccountTable.ts';
import type { EventBus } from './EventBus.ts';
import type {
  AccountManager,
  Camera,
  CameraFrameSource,
  DeviceController,
  DeviceDirectory,
  DeviceIntegrationContext,
  DeviceProvider,
  LiveControllerResult,
  ProviderDeps,
  ProviderListing,
} from './types.ts';
import { isCamera } from './types.ts';
import { isDeviceReachable } from './deviceEnablement.ts';
import { DevicePresence } from './DevicePresence.ts';
import { recordDeviceEvent } from '../events/recordDeviceEvent.ts';
import { recordEnablementTransition } from './deviceEnablementEvents.ts';
import {
  DEFAULT_RETRY_POLICY,
  describeProviderError,
  ProviderPermanentError,
  PublishingWithdrawRefused,
} from './providerFailure.ts';
import { AccountEntry } from './AccountEntry.ts';
import {
  applyAccountOverride,
  type AccountOverrides,
} from './accountOverrides.ts';

export class IntegrationManager
  implements DeviceDirectory, DeviceIntegrationContext
{
  private providers = new Map<string, DeviceProvider>();
  /** One per account started this run; a switched-off account's is stopped. */
  private readonly accounts = new Map<number, AccountEntry>();
  private deps: ProviderDeps;
  private mediaManager: MediaManager;
  private readonly presence: DevicePresence;
  private onSnapshotBuffer?: (deviceId: number, buffer: Buffer) => void;
  private readFrames?: CameraFrameSource['frames'];
  private readonly retiredListeners = new Set<(deviceId: number) => void>();
  private readonly overrides: AccountOverrides;
  constructor(
    db: Kysely<Database>,
    eventBus: EventBus,
    overrides: AccountOverrides = {},
  ) {
    this.overrides = overrides;
    this.mediaManager = new MediaManager(db);
    this.presence = new DevicePresence({
      db,
      eventBus,
      recordDeviceEvent: (input) => recordDeviceEvent({ db, eventBus }, input),
    });
    this.deps = {
      db,
      eventBus,
      logger: console,
      mediaManager: this.mediaManager,
      directory: this,
      accounts: this,
      presence: this.presence,
      onSnapshotBuffer: (deviceId, buffer) => {
        this.onSnapshotBuffer?.(deviceId, buffer);
      },
      cameraFrames: {
        frames: async (deviceIds, maxEdgePx) =>
          (await this.readFrames?.(deviceIds, maxEdgePx)) ?? new Map(),
      },
    };
  }

  /**
   * Preview cache write-through, and the frames accounts read back from it.
   * Live `getSnapshotBuffer` always hits the camera; this is how a successful
   * fetch also updates the last frame.
   */
  bindPreviewCache(cache: {
    remember: (deviceId: number, jpeg: Buffer) => void;
    forget: (deviceId: number) => void;
    getFrames: CameraFrameSource['frames'];
  }): void {
    this.onSnapshotBuffer = (deviceId, buffer) =>
      cache.remember(deviceId, buffer);
    this.readFrames = (deviceIds, maxEdgePx) =>
      cache.getFrames(deviceIds, maxEdgePx);
    this.onControllerRetired((deviceId) => cache.forget(deviceId));
  }

  /**
   * Hear about every controller this manager tears down, whether one device
   * was invalidated or its whole account was reinitialized. Anything holding
   * per-controller state (cached frames, in-flight writes) drops it here.
   * Returns the unsubscribe.
   */
  onControllerRetired(listener: (deviceId: number) => void): () => void {
    this.retiredListeners.add(listener);
    return () => this.retiredListeners.delete(listener);
  }

  private retireController(deviceId: number): void {
    for (const listener of this.retiredListeners) listener(deviceId);
  }

  getPresence(): DevicePresence {
    return this.presence;
  }

  getMediaManager(): MediaManager {
    return this.mediaManager;
  }

  registerProvider(provider: DeviceProvider) {
    this.providers.set(provider.name, provider);
  }

  getProviders(): ProviderListing[] {
    return Array.from(this.providers.values()).map((p) => ({
      name: p.name,
      internal: p.internal ?? false,
      category: p.category,
      capabilities: p.capabilities,
    }));
  }

  validateAccountConfig(providerName: string, config: unknown): boolean {
    const provider = this.providers.get(providerName);
    if (!provider) return false;
    return provider.validateAccountConfig(config);
  }

  async probeAccountConfig(providerName: string, config: unknown) {
    const provider = this.providers.get(providerName);
    if (!provider) {
      throw new Error(`Provider ${providerName} not found`);
    }
    await provider.probeAccountConfig?.(config);
  }

  reconcileRuntimeState(
    providerName: string,
    args: {
      previousConfig: unknown;
      nextConfig: unknown;
      runtimeState: unknown;
    },
  ): Record<string, unknown> {
    const provider = this.providers.get(providerName);
    // isRecord rejects arrays, so a `[]` runtime_state cannot be echoed back
    // and re-persisted as '[]'.
    const current = isRecord(args.runtimeState) ? args.runtimeState : {};
    if (!provider?.reconcileRuntimeState) return current;
    return provider.reconcileRuntimeState(args);
  }

  async validateAccountConfigChange(
    accountId: number,
    providerName: string,
    args: { previousConfig: unknown; nextConfig: unknown },
  ): Promise<string | null> {
    const provider = this.providers.get(providerName);
    // Only count devices when a provider actually cares — this runs on every
    // account config PATCH.
    if (!provider?.validateAccountConfigChange) return null;

    const row = await this.deps.db
      .selectFrom('device')
      .select((eb) => eb.fn.countAll().as('device_count'))
      .where('provider_account_id', '=', accountId)
      .executeTakeFirst();

    return provider.validateAccountConfigChange({
      ...args,
      registeredDeviceCount: Number(row?.device_count ?? 0),
    });
  }

  async initialize() {
    await this.mediaManager.initialize();
    await this.presence.hydrateAll();

    // Load all provider accounts
    const accounts = await this.deps.db
      .selectFrom('provider_account')
      .selectAll()
      .where('enabled', '=', 1) // Assuming 1 is true in SQLite/Kysely mapping
      .execute();

    // Side by side: a start never throws, and one account waiting out a slow
    // remote must not hold up the others or the server's listen.
    await Promise.all(
      accounts.map((account) => this.entryFor(account)?.start()),
    );
  }

  async initializeAccount(accountId: number) {
    const account = await this.deps.db
      .selectFrom('provider_account')
      .selectAll()
      .where('id', '=', accountId)
      .executeTakeFirst();

    if (!account) {
      throw new Error(`Account ${accountId} not found`);
    }

    const provider = this.providers.get(account.provider);
    if (!provider) {
      throw new Error(`Provider ${account.provider} not found`);
    }

    const devices = await this.deps.db
      .selectFrom('device')
      .select(['id', 'enabled'])
      .where('provider_account_id', '=', accountId)
      .execute();

    // Teardown disconnects every controller, and a disconnect reports offline.
    // That is our own doing, so it must not reach the timeline as an outage.
    for (const device of devices) {
      this.presence.forget(device.id);
      this.retireController(device.id);
    }

    // Stopping also voids whatever retry was pending: what follows is either
    // off or a fresh start.
    const entry = this.entryFor(account);
    await entry?.stop();

    // After the shutdown so no suppressed teardown can trail it, and before
    // the manager below reconnects so an `enabled` always precedes its
    // `online`.
    for (const device of devices) {
      await recordEnablementTransition(
        this.deps,
        device.id,
        { enabled: device.enabled, account_enabled: account.enabled },
        'account',
      );
    }

    // Quiet rather than throwing: callers want the runtime to match the row,
    // not to start this account. `initialize()` skips disabled accounts the
    // same way at startup.
    if (!account.enabled) return;

    // Before the manager reconnects, so the `online` that follows is heard.
    // Devices switched off individually stay suppressed.
    for (const device of devices) {
      if (device.enabled) await this.presence.resume(device.id);
    }

    await entry?.start();
  }

  /** The account's entry, made on first use; `undefined` for an unknown provider. */
  private entryFor(account: ProviderAccount): AccountEntry | undefined {
    if (!this.providers.has(account.provider)) {
      console.warn(
        `Provider ${account.provider} not found for account ${account.id}`,
      );
      return undefined;
    }
    return this.accounts.get(account.id) ?? this.createEntry(account.id);
  }

  /** The provider is looked up per start, from the row that start loaded. */
  private createEntry(accountId: number): AccountEntry {
    const entry = new AccountEntry({
      accountId,
      createManager: (account, health) => {
        const provider = this.providers.get(account.provider);
        if (!provider) {
          throw new ProviderPermanentError(
            `Provider ${account.provider} not found`,
          );
        }
        const deps = { ...this.deps, health };
        const override = this.overrides[account.id];
        if (!override) return provider.createAccountManager(account, deps);

        const effective = applyAccountOverride(account, override);
        if (!provider.validateAccountConfig(effective.config)) {
          throw new ProviderPermanentError(
            `Account override for ${account.id} leaves an invalid ${account.provider} config`,
          );
        }
        return provider.createAccountManager(effective, deps);
      },
      retryPolicy: (account) =>
        this.providers.get(account.provider)?.retryPolicy ??
        DEFAULT_RETRY_POLICY,
      loadAccount: () =>
        this.deps.db
          .selectFrom('provider_account')
          .selectAll()
          .where('id', '=', accountId)
          .executeTakeFirst(),
      onDown: () => this.takeAccountDevicesDown(accountId),
      logger: console,
    });
    this.accounts.set(accountId, entry);
    return entry;
  }

  /**
   * An account that lost its remote takes its devices with it: offline, with
   * the account as the cause, and their controllers retired.
   */
  private async takeAccountDevicesDown(accountId: number): Promise<void> {
    const devices = await this.deps.db
      .selectFrom('device')
      .select(['id', 'enabled'])
      .where('provider_account_id', '=', accountId)
      .execute();
    for (const device of devices) {
      if (device.enabled) {
        this.presence.reportOffline(device.id, { cause: 'account' });
      }
      this.retireController(device.id);
    }
  }

  /** `null` for an account that is not running: switched off, or unknown. */
  /**
   * Clear what a publishing account left at its destination and forget it.
   * False when the account's provider publishes nothing. Refused, as
   * `PublishingWithdrawRefused`, while the account is switched on or its
   * destination cannot be reached.
   */
  async withdrawPublished(account: ProviderAccount): Promise<boolean> {
    const provider = this.providers.get(account.provider);
    if (!provider?.withdrawPublished) return false;
    // A running account would announce everything again on its next pass.
    if (account.enabled) {
      throw new PublishingWithdrawRefused(
        'Switch the account off before removing what it published',
      );
    }
    const runtimeState = await provider
      .withdrawPublished(account, this.deps)
      .catch((error: unknown) => {
        throw new PublishingWithdrawRefused(describeProviderError(error), {
          cause: error,
        });
      });
    await this.deps.db
      .updateTable('provider_account')
      .set({ runtime_state: runtimeState })
      .where('id', '=', account.id)
      .execute();
    return true;
  }

  getAccountHealth(accountId: number): ProviderAccountHealthDTO | null {
    return this.accounts.get(accountId)?.getHealth() ?? null;
  }

  getAccountManager(accountId: number): AccountManager | undefined {
    return this.accounts.get(accountId)?.manager;
  }

  /** Inject a pre-built account manager without provider initialization (test seam). */
  registerAccountManager(accountId: number, manager: AccountManager): void {
    (this.accounts.get(accountId) ?? this.createEntry(accountId)).adopt(
      manager,
    );
  }

  /** Teardown cached controller for a device so next use gets fresh config (e.g. after PATCH device). */
  async invalidateDeviceController(deviceId: number): Promise<void> {
    this.retireController(deviceId);
    const device = await this.deps.db
      .selectFrom('device')
      .select(['provider_account_id'])
      .where('id', '=', deviceId)
      .executeTakeFirst();
    if (!device) return;
    const manager = this.getAccountManager(device.provider_account_id);
    if (manager?.invalidateDeviceController) {
      await manager.invalidateDeviceController(deviceId);
    }
  }

  /**
   * A device row carrying its account's switch, which is the only form in which
   * reachability can be judged. Anything that asks `isDeviceReachable` loads a
   * device through here, so no caller can accidentally judge on half the answer.
   */
  private async loadReachableDevice(
    deviceId: number,
  ): Promise<(Device & { account_enabled: number }) | undefined> {
    return this.deps.db
      .selectFrom('device')
      .innerJoin(
        'provider_account',
        'device.provider_account_id',
        'provider_account.id',
      )
      .selectAll('device')
      .select('provider_account.enabled as account_enabled')
      .where('device.id', '=', deviceId)
      .executeTakeFirst();
  }

  /**
   * Make the running process match what the device row now says, after a patch
   * that may have moved either the config or the enable switch.
   */
  async reconcileDeviceController(deviceId: number): Promise<void> {
    const device = await this.loadReachableDevice(deviceId);
    if (!device) return;

    // Unconditional: the config may have changed while the device stayed on.
    await this.invalidateDeviceController(deviceId);

    if (isDeviceReachable(device)) {
      // Both before instantiating: reconnecting reports online, and that
      // transition is real news the user should see — and it must land after
      // the switch event, which a provider whose connect reports online
      // synchronously would otherwise tie on the same millisecond.
      await recordEnablementTransition(this.deps, deviceId, device, 'device');
      await this.presence.resume(deviceId);
      this.instantiateDeviceController(device);
    } else {
      this.presence.forget(deviceId);
      await recordEnablementTransition(this.deps, deviceId, device, 'device');
    }
  }

  /**
   * The gate that makes "disabled" mean disabled: for a provider like ESPHome
   * instantiating *is* connecting, and `mapDevice` instantiates for every row
   * it maps, so evicting a controller is never enough. A disabled account
   * needs no check here — its entry has no manager mounted.
   */
  instantiateDeviceController(device: Device): DeviceController | undefined {
    if (!device.enabled) {
      return undefined;
    }

    const manager = this.getAccountManager(device.provider_account_id);
    if (!manager) {
      return undefined;
    }
    return manager.instantiateDeviceController(device);
  }

  async instantiateController(
    deviceId: number,
  ): Promise<DeviceController | undefined> {
    const resolved = await this.resolveLiveController(deviceId);
    return resolved.ok ? resolved.controller : undefined;
  }

  /**
   * Like `instantiateController`, but says why it failed, so a route can tell
   * "you switched this off" apart from "this is broken".
   */
  async resolveLiveController(deviceId: number): Promise<LiveControllerResult> {
    const device = await this.loadReachableDevice(deviceId);

    if (!device) return { ok: false, reason: 'missing' };
    if (!isDeviceReachable(device)) return { ok: false, reason: 'disabled' };

    const controller = this.instantiateDeviceController(device);
    return controller
      ? { ok: true, controller }
      : { ok: false, reason: 'unavailable' };
  }

  async getLinkedCamera(deviceId: number): Promise<Camera | undefined> {
    // Check for external linked camera first
    const link = await this.deps.db
      .selectFrom('device_camera')
      .where('device_id', '=', deviceId)
      .select(['camera_id', 'config'])
      .executeTakeFirst();

    if (link) {
      // Use external linked camera
      const controller = await this.instantiateController(link.camera_id);
      if (controller && isCamera(controller)) {
        const camera = controller;
        const config = link.config || {};

        // Return a proxy that injects the config
        return {
          ...camera,
          deviceId: camera.deviceId,
          connect: camera.connect.bind(camera),
          disconnect: camera.disconnect.bind(camera),
          getStatus: camera.getStatus.bind(camera),
          captureSnapshot: async (options) => {
            return camera.captureSnapshot({
              ...options,
              crop: config.crop,
              rotate: config.rotate,
            });
          },
        };
      }
      return undefined;
    }

    // Fall back to integrated camera if no external link
    const requestingController = await this.instantiateController(deviceId);
    if (requestingController && isCamera(requestingController)) {
      const integratedCamera = requestingController;
      // Check if integrated camera is available and enabled
      const state = requestingController.getState?.();
      if (state && 'hasCamera' in state && state.hasCamera) {
        return integratedCamera;
      }
    }

    return undefined;
  }

  async shutdown() {
    // `stop` never throws: a manager's own shutdown error is logged inside.
    await Promise.all([...this.accounts.values()].map((entry) => entry.stop()));
  }
}
