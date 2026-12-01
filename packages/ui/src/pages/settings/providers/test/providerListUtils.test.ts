import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { GetDeviceResponseDTO, ProviderInfoDTO } from 'shared';

import {
  accountDeviceCount,
  countDevicesByAccount,
} from '../providerListUtils.ts';

/**
 * The helper only reads `provider_account_id`, so the fixture is a real
 * (structurally checked) slice of the DTO rather than a cast into existence.
 */
function device(
  provider_account_id: number,
): Pick<GetDeviceResponseDTO, 'provider_account_id'> {
  return { provider_account_id };
}

describe('countDevicesByAccount', () => {
  it('groups devices by their provider account', () => {
    const counts = countDevicesByAccount([device(10), device(10), device(20)]);

    assert.equal(counts.get(10), 2);
    assert.equal(counts.get(20), 1);
  });

  it('omits accounts with no devices so callers can default to zero', () => {
    const counts = countDevicesByAccount([device(10)]);

    assert.equal(counts.has(99), false);
    assert.equal(counts.get(99) ?? 0, 0);
  });

  it('counts disabled devices too', () => {
    const disabled = { ...device(10), enabled: false };
    const counts = countDevicesByAccount([disabled, device(10)]);

    assert.equal(counts.get(10), 2);
  });

  it('returns an empty map for no devices', () => {
    assert.equal(countDevicesByAccount([]).size, 0);
  });
});

describe('accountDeviceCount', () => {
  const providers: Pick<ProviderInfoDTO, 'name' | 'capabilities'>[] = [
    { name: 'feeders', capabilities: { supported_device_types: ['feeder'] } },
    { name: 'broker', capabilities: { supported_device_types: [] } },
  ];
  const counts = countDevicesByAccount([device(10), device(10)]);

  it('counts the devices of an account whose provider registers them', () => {
    assert.equal(
      accountDeviceCount({ id: 10, provider: 'feeders' }, providers, counts),
      2,
    );
  });

  it('keeps a zero for a device provider with nothing registered yet', () => {
    assert.equal(
      accountDeviceCount({ id: 11, provider: 'feeders' }, providers, counts),
      0,
    );
  });

  it('has no count for an account whose provider registers no devices', () => {
    assert.equal(
      accountDeviceCount({ id: 12, provider: 'broker' }, providers, counts),
      null,
    );
  });

  it('keeps the count for an account whose provider is not registered', () => {
    assert.equal(
      accountDeviceCount({ id: 10, provider: 'gone' }, providers, counts),
      2,
    );
  });
});
