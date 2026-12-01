import type {
  GetDeviceResponseDTO,
  ProviderAccountDTO,
  ProviderInfoDTO,
} from 'shared';
import { providerRegistersDevices } from '../provider-wizard/wizardPlan.ts';

/**
 * Devices per provider account, keyed by `provider_account_id`.
 *
 * Derived client-side from the already-cached device list rather than asking
 * the API for a count — every device DTO carries its account id.
 *
 * Accounts with no devices are absent from the map; callers default to 0. That
 * keeps "0 devices" visible in the listing, which is exactly the signal you
 * want for an account whose connect flow was abandoned partway.
 *
 * Takes only the field it reads, so tests can build rows without inventing a
 * whole device DTO (or casting one into existence).
 */
export function countDevicesByAccount(
  devices: ReadonlyArray<Pick<GetDeviceResponseDTO, 'provider_account_id'>>,
): Map<number, number> {
  const counts = new Map<number, number>();
  for (const device of devices) {
    const accountId = device.provider_account_id;
    counts.set(accountId, (counts.get(accountId) ?? 0) + 1);
  }
  return counts;
}

/**
 * The device count an account's row shows, or `null` for an account whose
 * provider registers no devices: "0 devices" on a broker or a model endpoint
 * reads as something missing. `providerRegistersDevices` decides which those
 * are.
 */
export function accountDeviceCount(
  account: Pick<ProviderAccountDTO, 'id' | 'provider'>,
  providers: ReadonlyArray<Pick<ProviderInfoDTO, 'name' | 'capabilities'>>,
  counts: ReadonlyMap<number, number>,
): number | null {
  const capabilities = providers.find(
    (provider) => provider.name === account.provider,
  )?.capabilities;
  if (!providerRegistersDevices(capabilities)) return null;
  return counts.get(account.id) ?? 0;
}
