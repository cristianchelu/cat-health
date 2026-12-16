import {
  isRecord,
  parseWithSchema,
  PetKitAccountConfigSchema,
  PetKitDeviceConfigSchema,
} from 'shared';
import type { ProviderCapabilities } from 'shared';
import { createWeriftLiveFramePeer } from '../../../../lib/petkit/index.ts';
import type {
  AccountDeps,
  AccountManager,
  DeviceProvider,
  ProviderAccount,
} from '../../types.ts';
import { parseRuntimeState } from './accountState.ts';
import { PetKitAccountManager } from './PetKitAccountManager.ts';

export class PetKitProvider implements DeviceProvider {
  readonly name = 'petkit';
  readonly category = 'devices';
  readonly internal = false;
  readonly capabilities: ProviderCapabilities = {
    supports_discovery: true,
    supports_pet_linking: true,
    supported_device_types: ['litterbox', 'feeder'],
  };

  createAccountManager(
    account: ProviderAccount,
    deps: AccountDeps,
  ): AccountManager {
    return new PetKitAccountManager(account, deps, {
      createLiveFramePeer: () => createWeriftLiveFramePeer(),
    });
  }

  /** The product name PetKit's catalog gave the device at discovery. */
  deviceModel({ config }: { config: unknown }): string | null {
    return (
      parseWithSchema(PetKitDeviceConfigSchema, config)?.model_name ?? null
    );
  }

  validateAccountConfig(config: unknown): boolean {
    if (!isRecord(config)) return false;

    const parsed = parseWithSchema(PetKitAccountConfigSchema, config);
    return (
      parsed != null && parsed.username.length > 0 && parsed.password.length > 0
    );
  }

  /**
   * A different username is a different PetKit account, and every registered
   * device row already holds an `external_id` naming a device in the *old*
   * household. Nothing re-derives those ids on a config edit.
   */
  validateAccountConfigChange({
    previousConfig,
    nextConfig,
    registeredDeviceCount,
  }: {
    previousConfig: unknown;
    nextConfig: unknown;
    registeredDeviceCount: number;
  }): string | null {
    if (registeredDeviceCount === 0) return null;

    const prev = isRecord(previousConfig) ? previousConfig : {};
    const next = isRecord(nextConfig) ? nextConfig : {};
    if (prev.username === next.username) return null;

    return `Cannot change the account email while ${registeredDeviceCount} device(s) are registered to it: their remote ids belong to the previous account. Remove the devices first, or add a separate account.`;
  }

  reconcileRuntimeState({
    previousConfig,
    nextConfig,
    runtimeState,
  }: {
    previousConfig: unknown;
    nextConfig: unknown;
    runtimeState: unknown;
  }): Record<string, unknown> {
    const prev = isRecord(previousConfig) ? previousConfig : {};
    const next = isRecord(nextConfig) ? nextConfig : {};
    const runtime = parseRuntimeState(runtimeState);

    const usernameChanged = prev.username !== next.username;
    const passwordChanged = prev.password !== next.password;
    if (!usernameChanged && !passwordChanged) return runtime;

    // A cached session belongs to the old credentials; keeping it would let
    // the manager keep authenticating as the previous account until expiry.
    delete runtime.session_id;
    delete runtime.session_user_id;
    delete runtime.session_expires_in;
    delete runtime.session_created_at;
    delete runtime.api_base_url;
    delete runtime.region;

    // A different username is a different account, so ingest cursors point
    // into someone else's history. A rotated password is the same account,
    // so the cursors stay valid and a full re-ingest is avoided.
    if (usernameChanged) delete runtime.sync;

    return runtime;
  }
}
