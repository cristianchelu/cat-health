import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type {
  DiscoveredDeviceDTO,
  GetDeviceResponseDTO,
  ProviderAccountDTO,
} from 'shared';

import { describeCandidates, importDevices } from '../importSelection.ts';
import { getFlow } from '../flows/registry.ts';
import type { ImportableDevice } from '../wizardTypes.ts';

const candidate = (
  externalId: string,
  options?: {
    type?: DiscoveredDeviceDTO['type'];
    supported?: boolean;
  },
): DiscoveredDeviceDTO => ({
  externalId,
  name: `Device ${externalId}`,
  ...(options?.type ? { type: options.type } : {}),
  ...(options?.supported !== undefined ? { supported: options.supported } : {}),
  config: { product_id: 4, household_id: 42 },
});

const importable = (externalId: string): ImportableDevice => ({
  externalId,
  name: `Device ${externalId}`,
  type: 'feeder',
  config: { product_id: 4, household_id: 42 },
});

const existing = (
  externalId: string,
  provider_account_id: number,
): GetDeviceResponseDTO => ({
  id: 70001,
  provider_account_id,
  provider: 'surepet',
  external_id: externalId,
  name: `Device ${externalId}`,
  type: 'feeder',
  config: {},
  stored_secrets: [],
  enabled: true,
  account_enabled: true,
  account_health_state: null,
  last_seen: null,
  status: null,
  model: null,
  live_feed: false,
  camera_link: null,
  recognition: null,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
});

describe('describeCandidates', () => {
  it('marks devices already imported into this account', () => {
    const [row] = describeCandidates(
      [candidate('a', { type: 'feeder' })],
      [existing('a', 1)],
      1,
    );
    assert.equal(row.disabledReason, 'already-added');
  });

  it('does not confuse the same external id on another account', () => {
    const [row] = describeCandidates(
      [candidate('a', { type: 'feeder' })],
      [existing('a', 99)],
      1,
    );
    assert.equal(row.disabledReason, undefined);
  });

  it('describes unsupported hardware rather than hiding it', () => {
    const rows = describeCandidates(
      [candidate('a', { type: 'camera', supported: false })],
      [],
      1,
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].disabledReason, 'unsupported');
  });

  it('marks a device of unknown type unsupported', () => {
    const rows = describeCandidates([candidate('a')], [], 1);
    assert.equal(rows[0].disabledReason, 'unsupported');
  });

  it('reports already-added ahead of unsupported', () => {
    const [row] = describeCandidates(
      [candidate('a', { type: 'camera', supported: false })],
      [existing('a', 1)],
      1,
    );
    assert.equal(row.disabledReason, 'already-added');
  });

  it('keeps one row per external id, the first it saw', () => {
    const first = { ...candidate('a', { type: 'feeder' }), name: 'First' };
    const second = { ...candidate('a', { type: 'feeder' }), name: 'Second' };
    const rows = describeCandidates(
      [first, second, candidate('b', { type: 'feeder' })],
      [],
      1,
    );
    assert.deepEqual(
      rows.map((r) => r.device.name),
      ['First', 'Device b'],
    );
  });

  it('treats omitted supported as importable', () => {
    const rows = describeCandidates(
      [candidate('a', { type: 'feeder' }), candidate('b', { type: 'feeder' })],
      [],
      1,
    );
    assert.deepEqual(
      rows.map((r) => r.disabledReason),
      [undefined, undefined],
    );
  });
});

describe('importDevices', () => {
  it('keeps going after a failure and reports per device', async () => {
    const outcomes = await importDevices(
      [importable('a'), importable('b'), importable('c')],
      async (device) => {
        if (device.externalId === 'b') throw new Error('boom');
      },
    );
    assert.deepEqual(
      outcomes.map((o) => o.ok),
      [true, false, true],
    );
  });

  it('does nothing for an empty selection', async () => {
    let called = 0;
    const outcomes = await importDevices([], async () => {
      called += 1;
    });
    assert.equal(called, 0);
    assert.deepEqual(outcomes, []);
  });
});

describe('surepet buildDeviceFromDiscovery', () => {
  it('builds the device a SurePet import posts', () => {
    const build = getFlow('surepet').buildDeviceFromDiscovery;
    assert.ok(build, 'surepet should support direct import');

    const account: ProviderAccountDTO = {
      id: 7,
      provider: 'surepet',
      name: 'Home',
      config: {},
      stored_secrets: [],
      enabled: true,
      internal: false,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
      health: null,
    };
    const device = importable('99');

    assert.deepEqual(build(account, device), {
      provider_account_id: 7,
      external_id: '99',
      name: 'Device 99',
      type: 'feeder',
      config: { product_id: 4, household_id: 42 },
    });
  });

  it('is absent for flows whose form collects more than a name', () => {
    assert.equal(getFlow('esphome').buildDeviceFromDiscovery, undefined);
  });
});
