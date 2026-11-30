import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEVICE_SIGNAL_KEYS } from 'shared';
import {
  collectDeviceSignals,
  type DeviceSignalSources,
} from '../deviceSignals.ts';
import { percentSignal } from '../signalBuilders.ts';
import type { DeviceController } from '../types.ts';

const DEVICE = { id: 7, enabled: 1, account_enabled: 1 };
const NOW = Date.UTC(2026, 0, 2);
const LAST_SEEN_MS = NOW - 3_600_000;

const BATTERY = percentSignal(
  { key: DEVICE_SIGNAL_KEYS.BATTERY, icon: 'battery' },
  80,
);

const controller: DeviceController = {
  deviceId: DEVICE.id,
  connect: async () => {},
  disconnect: async () => {},
  getStatus: () => 'online',
  getSignals: () => [BATTERY],
};

function collect(overrides: Partial<DeviceSignalSources>) {
  const errors: unknown[] = [];
  const reading = collectDeviceSignals(DEVICE, {
    presence: {
      getSnapshot: async () => ({
        status: 'online',
        lastSeenMs: LAST_SEEN_MS,
      }),
    },
    getController: () => controller,
    now: NOW,
    onControllerError: (error) => errors.push(error),
    ...overrides,
  });
  return { reading, errors };
}

describe('collectDeviceSignals', () => {
  it('reports a controller that cannot be loaded as an error, with the offline alarm alone', async () => {
    const failure = new Error('bad config');
    const { reading, errors } = collect({
      getController: () => {
        throw failure;
      },
    });

    const { status, lastSeenMs, signals } = await reading;
    assert.equal(status, 'error');
    assert.equal(lastSeenMs, LAST_SEEN_MS);
    assert.deepEqual(
      signals.map((signal) => signal.key),
      [DEVICE_SIGNAL_KEYS.OFFLINE, DEVICE_SIGNAL_KEYS.LAST_SEEN],
    );
    assert.deepEqual(errors, [failure]);
  });

  it('counts a failed caller read as a controller failure', async () => {
    const failure = new Error('state unavailable');
    const { reading, errors } = collect({
      readController: () => {
        throw failure;
      },
    });

    const { status, signals } = await reading;
    assert.equal(status, 'error');
    assert.ok(!signals.some((signal) => signal.key === BATTERY.key));
    assert.deepEqual(errors, [failure]);
  });
});
