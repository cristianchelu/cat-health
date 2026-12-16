import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { DiscoveredDeviceDTO, GetDeviceResponseDTO } from 'shared';

import { describeCandidates, importDevices } from '../importSelection.ts';
import { getFlow } from '../flows/registry.ts';
import type { ImportableDevice } from '../wizardTypes.ts';
import type { ProviderAccountDTO } from 'shared';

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
): GetDeviceResponseDTO =>
  ({ external_id: externalId, provider_account_id }) as GetDeviceResponseDTO;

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

  it('marks unrecognised SKUs unsupported when supported is false', () => {
    const rows = describeCandidates(
      [candidate('a', { supported: false })],
      [],
      1,
    );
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

  it('keeps one row per external id', () => {
    const rows = describeCandidates(
      [
        candidate('a', { type: 'feeder' }),
        candidate('a', { type: 'feeder' }),
        candidate('b', { type: 'feeder' }),
      ],
      [],
      1,
    );
    assert.deepEqual(
      rows.map((r) => r.device.externalId),
      ['a', 'b'],
    );
  });

  it('keeps the first occurrence of a duplicated external id', () => {
    const first = { ...candidate('a', { type: 'feeder' }), name: 'First' };
    const second = { ...candidate('a', { type: 'feeder' }), name: 'Second' };
    const rows = describeCandidates([first, second], [], 1);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].device.name, 'First');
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

  it('leaves supported devices undisabled', () => {
    const rows = describeCandidates(
      [
        candidate('a', { type: 'feeder', supported: true }),
        candidate('b', { type: 'feeder', supported: true }),
      ],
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
  it('submits sequentially, in order', async () => {
    const order: string[] = [];
    await importDevices([importable('a'), importable('b')], async (device) => {
      order.push(device.externalId);
    });
    assert.deepEqual(order, ['a', 'b']);
  });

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
    assert.equal(outcomes.filter((o) => o.ok).length, 2);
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
  it('matches what the registration form would have submitted', () => {
    const build = getFlow('surepet').buildDeviceFromDiscovery;
    assert.ok(build, 'surepet should support direct import');

    const account = { id: 7 } as ProviderAccountDTO;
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
