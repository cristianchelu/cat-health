import {
  DEFAULT_FOOD_COMPARTMENT_ID,
  isRecord,
  parseWithSchema,
  PETLIBRO_PASSWORD_MAX_LENGTH,
  PetLibroAccountConfigSchema,
  type PetLibroAccountConfig,
  type ProviderRemotePet,
} from 'shared';

import { recordExternalDeviceEvent } from '../../../events/recordDeviceEvent.ts';
import { resolveFoodIdForCompartment } from '../../../food/enrichFoodIntake.ts';
import {
  failsAccountAtOnce,
  ProviderPermanentError,
} from '../../providerFailure.ts';
import type {
  AccountDeps,
  AccountManager,
  Device,
  DiscoveredDevice,
  ProviderAccount,
} from '../../types.ts';
import {
  PETLIBRO_API_HOSTS,
  PETLIBRO_DEFAULT_TIME_ZONE,
  PETLIBRO_POLL_INTERVAL_MS,
  PETLIBRO_PRODUCT_TYPES,
  PETLIBRO_UNAVAILABLE_AFTER_FAILURES,
  petLibroApiHost,
} from './constants.ts';
import { discoverPetLibroDevices, remotePetsFromCloud } from './discovery.ts';
import { PetLibroClient } from './PetLibroClient.ts';
import { PetLibroDeviceController } from './PetLibroDeviceController.ts';
import type { PetLibroFeederWriter } from './feederControls.ts';
import {
  PetLibroDeviceConfigSchema,
  PetLibroRuntimeStateSchema,
  PetLibroSyncStateSchema,
  type PetLibroRuntimeState,
} from './petlibroSchemas.ts';
import type { SkippedItem } from '../../../../lib/responseShape.ts';
import {
  dispenseEvent,
  dispensesFromRecords,
  filesWorkRecords,
  gramsPerPortion,
  workRecordWindow,
  type PetLibroDispense,
  type PortionGrams,
} from './workRecords.ts';

export function parsePetLibroAccountConfig(
  config: unknown,
): PetLibroAccountConfig {
  const parsed = parseWithSchema(PetLibroAccountConfigSchema, config);
  if (!parsed) {
    throw new ProviderPermanentError(
      `PetLibro account config must include an email, a password of at most ${PETLIBRO_PASSWORD_MAX_LENGTH} characters and a known region`,
    );
  }
  return parsed;
}

/**
 * Runtime state is optional and provider-owned. A field that fails its check
 * is dropped on its own, so a bad token never costs the sync cursors.
 */
function parseRuntimeState(runtimeState: unknown): PetLibroRuntimeState {
  const whole = parseWithSchema(PetLibroRuntimeStateSchema, runtimeState);
  if (whole) return { ...whole };
  if (!isRecord(runtimeState)) return {};

  const salvaged: PetLibroRuntimeState = {};
  const { token, sync } = runtimeState;
  if (typeof token === 'string' && token.length > 0) salvaged.token = token;
  const parsedSync = parseWithSchema(PetLibroSyncStateSchema, sync);
  if (parsedSync) salvaged.sync = parsedSync;
  return salvaged;
}

export class PetLibroAccountManager implements AccountManager {
  readonly accountId: number;
  private readonly deps: AccountDeps;
  private readonly config: PetLibroAccountConfig;
  private readonly runtime: PetLibroRuntimeState;
  private client: PetLibroClient | null = null;
  private controllers = new Map<number, PetLibroDeviceController>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  /** Polls run one after another, so two never move a feeder's cursor at once. */
  private pollQueue: Promise<void> = Promise.resolve();
  private pollsQueued = 0;
  private consecutiveFailures = 0;
  /** List items the client dropped for failing their check, since start. */
  private skippedItems = 0;
  /**
   * Set by `shutdown()`. A config edit replaces the manager after the route has
   * written the reconciled runtime state, so a poll still awaiting the network
   * must not write this instance's stale token or cursors back over it.
   */
  private retired = false;

  constructor(account: ProviderAccount, deps: AccountDeps) {
    this.accountId = account.id;
    this.deps = deps;
    this.config = parsePetLibroAccountConfig(account.config);
    this.runtime = parseRuntimeState(account.runtime_state);
  }

  async initialize(): Promise<void> {
    const host = petLibroApiHost(this.config.region);
    if (host !== PETLIBRO_API_HOSTS[this.config.region]) {
      this.deps.logger.warn(
        `PetLibro account ${this.accountId} talks to ${host}, not the PetLibro cloud`,
      );
    }
    const devices = await this.deps.db
      .selectFrom('device')
      .selectAll()
      .where('provider_account_id', '=', this.accountId)
      .where('enabled', '=', 1)
      .execute();
    for (const device of devices) {
      this.instantiateDeviceController(device);
    }

    // The first poll answers for the account: a rejected login or an
    // unreachable cloud fails the start, and the integration manager retries.
    await this.pollOnce();

    this.pollTimer = setInterval(() => {
      if (this.pollsQueued === 0) void this.poll();
    }, PETLIBRO_POLL_INTERVAL_MS);
  }

  async shutdown(): Promise<void> {
    this.retired = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    for (const controller of this.controllers.values()) {
      await controller.disconnect();
    }
    this.controllers.clear();
    this.client = null;
  }

  async discoverDevices(): Promise<DiscoveredDevice[]> {
    return discoverPetLibroDevices(await this.ensureClient().listDevices());
  }

  async listRemotePets(): Promise<ProviderRemotePet[]> {
    return remotePetsFromCloud(await this.ensureClient().listPets());
  }

  instantiateDeviceController(device: Device): PetLibroDeviceController {
    const existing = this.controllers.get(device.id);
    if (existing) return existing;

    const controller = new PetLibroDeviceController(
      device,
      this.deps,
      this.feederWriter(device.id),
    );
    this.controllers.set(device.id, controller);
    return controller;
  }

  /** One feeder's commands, sent as the account's current client. */
  private feederWriter(deviceId: number): PetLibroFeederWriter {
    const controllerOf = () => {
      const controller = this.controllers.get(deviceId);
      if (!controller) throw new Error(`PetLibro device ${deviceId} is gone`);
      return controller;
    };
    return {
      feed: (portions) =>
        this.ensureClient().manualFeeding(controllerOf().deviceSn, portions),
      resetDesiccant: () =>
        this.ensureClient().resetDesiccant(controllerOf().deviceSn),
      clearBowlWeight: () =>
        this.ensureClient().clearBowlWeight(controllerOf().deviceSn),
      refresh: () => this.readLiveState(controllerOf()),
    };
  }

  async invalidateDeviceController(deviceId: number): Promise<void> {
    const controller = this.controllers.get(deviceId);
    if (!controller) return;

    const device = await this.deps.db
      .selectFrom('device')
      .selectAll()
      .where('id', '=', deviceId)
      .executeTakeFirst();
    if (device) controller.updateDevice(device);
  }

  async validateDeviceConfig(device: {
    type: string;
    config: unknown;
  }): Promise<void> {
    const config = parseWithSchema(PetLibroDeviceConfigSchema, device.config);
    if (!config) {
      throw new Error('Invalid PetLibro device configuration');
    }
    const expected = PETLIBRO_PRODUCT_TYPES[config.product_name];
    if (expected !== device.type) {
      throw new Error(
        `PetLibro ${config.product_name} cannot be registered as a ${device.type}`,
      );
    }
  }

  /** Polls the new device before registration returns, so it never waits a full interval to say anything. */
  async onDeviceRegistered(device: Device): Promise<void> {
    await this.poll([this.instantiateDeviceController(device)]);
  }

  /**
   * One poll on the timer. Failures stay quiet until enough come in a row, or
   * one that `failsAccountAtOnce` names, and are then handed to the
   * integration manager, which owns bringing the account back.
   */
  private async poll(
    only?: readonly PetLibroDeviceController[],
  ): Promise<void> {
    try {
      await this.pollOnce(only);
      this.consecutiveFailures = 0;
    } catch (error) {
      if (this.retired) return;
      this.consecutiveFailures += 1;
      if (
        failsAccountAtOnce(error) ||
        this.consecutiveFailures >= PETLIBRO_UNAVAILABLE_AFTER_FAILURES
      ) {
        this.deps.health.fail(error);
        return;
      }
      this.deps.logger.warn('PetLibro poll failed:', error);
    }
  }

  /**
   * Presence for every device (or `only` those), then each feeder's new
   * dispenses, once the polls queued before it are done. One device failing
   * is logged and skipped; the poll throws only when every device failed, or
   * on a failure that is the account's rather than a device's.
   */
  private pollOnce(only?: readonly PetLibroDeviceController[]): Promise<void> {
    this.pollsQueued += 1;
    const run = this.pollQueue
      .then(() => this.pollDevices(only ?? [...this.controllers.values()]))
      .finally(() => {
        this.pollsQueued -= 1;
      });
    this.pollQueue = run.catch(() => undefined);
    return run;
  }

  private async pollDevices(
    controllers: readonly PetLibroDeviceController[],
  ): Promise<void> {
    if (this.retired) return;
    const failures: unknown[] = [];

    for (const controller of controllers) {
      try {
        await this.pollDevice(controller);
      } catch (error) {
        if (failsAccountAtOnce(error)) throw error;
        failures.push(error);
        this.deps.logger.error(
          `PetLibro device ${controller.deviceSn} poll failed:`,
          error,
        );
      }
      if (this.retired) return;
    }

    if (controllers.length > 0 && failures.length === controllers.length) {
      throw failures[0];
    }
  }

  private async pollDevice(
    controller: PetLibroDeviceController,
  ): Promise<void> {
    const client = this.ensureClient();
    await this.readLiveState(controller);

    if (
      controller.type === 'feeder' &&
      filesWorkRecords(controller.config?.product_name)
    ) {
      await this.syncDispenses(controller, client);
    }
  }

  /**
   * What the cloud says about the device now. A litter box keeps its drum
   * liner's countdown on the data side, and a weighing feeder its bowl
   * layout; both sides are read at once, and the live state still applies if
   * the data side fails.
   */
  private async readLiveState(
    controller: PetLibroDeviceController,
  ): Promise<void> {
    const client = this.ensureClient();
    const dataSide =
      controller.type === 'litterbox' || controller.weighs
        ? client.dataRealInfo(controller.deviceSn)
        : undefined;
    const [info, data] = await Promise.allSettled([
      client.realInfo(controller.deviceSn),
      dataSide,
    ]);
    if (info.status === 'rejected') throw info.reason;
    controller.applyRealInfo(info.value);
    if (data.status === 'rejected') throw data.reason;
    if (data.value) controller.applyDataRealInfo(data.value);
  }

  /**
   * Ingests a feeder's dispenses since its cursor and moves the cursor to the
   * end of the window, once everything in it is stored.
   */
  private async syncDispenses(
    controller: PetLibroDeviceController,
    client: PetLibroClient,
  ): Promise<void> {
    const sn = controller.deviceSn;
    const window = workRecordWindow(
      this.runtime.sync?.work_records?.[sn],
      Date.now(),
    );
    const records = await client.dispensesBetween(
      sn,
      window.startTime,
      window.endTime,
    );
    if (this.retired) return;

    const dispenses = dispensesFromRecords(records);
    if (dispenses.length > 0) {
      const portion = await this.gramsPerPortionOf(controller, client);
      for (const dispense of dispenses) {
        await this.ingestDispense(controller, dispense, portion);
      }
    }

    this.runtime.sync = {
      ...this.runtime.sync,
      work_records: {
        ...this.runtime.sync?.work_records,
        [sn]: window.endTime,
      },
    };
    await this.persistRuntimeState();
  }

  /** The device's ratio is asked for only when the user has not weighed a portion. */
  private async gramsPerPortionOf(
    controller: PetLibroDeviceController,
    client: PetLibroClient,
  ): Promise<PortionGrams> {
    const config = controller.config;
    if (config?.grams_per_portion != null) return gramsPerPortion(config);
    const info = await client.dataRealInfo(controller.deviceSn);
    return gramsPerPortion(config, info.portionToGramRatio);
  }

  /** Stores one dispense; one already stored is left as it is. */
  private async ingestDispense(
    controller: PetLibroDeviceController,
    dispense: PetLibroDispense,
    portion: PortionGrams,
  ): Promise<void> {
    const event = dispenseEvent(
      dispense,
      portion,
      resolveFoodIdForCompartment(
        controller.rowConfig,
        DEFAULT_FOOD_COMPARTMENT_ID,
      ),
    );
    await recordExternalDeviceEvent(this.deps, {
      deviceId: controller.deviceId,
      ...event,
    });
  }

  private ensureClient(): PetLibroClient {
    if (!this.client) {
      this.client = new PetLibroClient({
        email: this.config.email,
        password: this.config.password,
        region: this.config.region,
        timeZone: this.config.time_zone ?? PETLIBRO_DEFAULT_TIME_ZONE,
        token: this.runtime.token,
        onToken: (token) => this.onToken(token),
        onItemSkipped: (skipped) => this.onItemSkipped(skipped),
      });
    }
    return this.client;
  }

  private async onToken(token: string): Promise<void> {
    if (token === this.runtime.token) return;
    this.runtime.token = token;
    await this.persistRuntimeState();
  }

  private onItemSkipped(skipped: SkippedItem): void {
    this.skippedItems += 1;
    this.deps.logger.warn(
      `${skipped.request}: skipped an item at ${skipped.path} (${skipped.detail}); ${this.skippedItems} skipped since start`,
    );
  }

  /** Writes only `runtime_state`; `config` is the user's. */
  private async persistRuntimeState(): Promise<void> {
    if (this.retired) return;
    await this.deps.db
      .updateTable('provider_account')
      .set({ runtime_state: { ...this.runtime } })
      .where('id', '=', this.accountId)
      .execute();
  }
}
