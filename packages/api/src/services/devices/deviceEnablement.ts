import type { Kysely } from 'kysely';
import type { Database } from '../../database/index.ts';
import type { Device } from '../../database/types/DeviceTable.ts';

/**
 * Both switches must be on: a disabled account is never initialized, so it has
 * no manager to hand out controllers and its devices are as unreachable as one
 * switched off directly. The columns stay separate so the UI can say which.
 */
export function isDeviceReachable(device: {
  enabled: number | boolean;
  account_enabled: number | boolean;
}): boolean {
  return Boolean(device.enabled) && Boolean(device.account_enabled);
}

export type ReachableDevice = Device & { account_enabled: number };

/** Every device `isDeviceReachable` accepts. */
export async function loadReachableDevices(
  db: Kysely<Database>,
): Promise<ReachableDevice[]> {
  const devices = await db
    .selectFrom('device')
    .innerJoin(
      'provider_account',
      'device.provider_account_id',
      'provider_account.id',
    )
    .selectAll('device')
    .select('provider_account.enabled as account_enabled')
    .orderBy('device.id', 'asc')
    .execute();
  return devices.filter(isDeviceReachable);
}
