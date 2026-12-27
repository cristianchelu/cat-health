import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, it } from 'node:test';

import { BaseESPHomeController } from '../BaseESPHomeController.ts';
import type { Device, ProviderDeps } from '../../../types.ts';
import {
  MockEspHomeDevice,
  type MockDeviceOptions,
} from '../../../../../../test/helpers/mockEspHomeDevice.ts';

/** One sensor reading 42, which is what "connected and reading" looks like here. */
const WATER_LEVEL: MockDeviceOptions = {
  entities: [
    { type: 'sensor', key: 1, name: 'Water Level', objectId: 'water_level' },
  ],
  states: new Map([[1, 42]]),
};

const listen = (options: MockDeviceOptions = {}, port?: number) =>
  MockEspHomeDevice.listen({ ...WATER_LEVEL, ...options }, port);

/** Grab a free loopback port and release it, so a test can start closed. */
async function reservePort(): Promise<number> {
  const device = await listen();
  const port = device.port;
  await device.close();
  return port;
}

class TestController extends BaseESPHomeController {
  readonly presenceLog: string[] = [];
  readonly readings: unknown[] = [];

  constructor(port: number) {
    const device = {
      id: 1,
      name: 'Mock',
      type: 'water_fountain',
      config: { host: '127.0.0.1', port },
    } as unknown as Device;
    const presenceLog: string[] = [];
    const deps = {
      presence: {
        reportOnline: () => presenceLog.push('online'),
        reportOffline: () => presenceLog.push('offline'),
        recordActivity: () => {},
      },
    } as unknown as ProviderDeps;
    super(device, deps, {
      initialDelayMs: 25,
      maxDelayMs: 100,
      pingIntervalMs: 300,
      stallTimeoutMs: 1000,
      connectTimeoutMs: 2000,
    });
    this.presenceLog = presenceLog;
  }

  protected get deviceTypeName(): string {
    return 'mock';
  }
  protected onConnected(): void {}
  protected onEntitiesReceived(): void {}
  protected handleSensorUpdate(_key: number, state: unknown): void {
    this.readings.push(state);
  }
}

async function until(
  what: string,
  check: () => boolean,
  timeoutMs = 3000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await sleep(10);
  }
}

describe('ESPHome connection supervision', () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it('reconnects on its own after a live session drops', async () => {
    const device = await listen();
    cleanups.push(() => device.close());
    const controller = new TestController(device.port);
    cleanups.push(() => controller.disconnect());

    await controller.connect();
    assert.equal(controller.getStatus(), 'online');
    await until('first reading', () => controller.readings.includes(42));

    device.dropAll();
    await until('offline', () => controller.getStatus() === 'offline');
    await until('back online', () => controller.getStatus() === 'online');

    assert.equal(device.connections, 2, 'one reconnect, driven by the library');
    assert.deepEqual(controller.presenceLog.slice(-3), [
      'online',
      'offline',
      'online',
    ]);
  });

  it('lists only what a reflashed device has now', async () => {
    const device = await listen({
      entities: [
        { type: 'sensor', key: 1, name: 'Water Level' },
        { type: 'sensor', key: 2, name: 'Removed' },
      ],
    });
    const controller = new TestController(device.port);
    cleanups.push(() => controller.disconnect());
    await controller.connect();
    await until('first reading', () => controller.readings.includes(42));
    const { port } = device;
    await device.close();

    // The same sensor under a new key, as ESPHome 2026.12 lists it.
    const reflashed = await listen(
      {
        entities: [{ type: 'sensor', key: 9, name: 'Water Level' }],
        states: new Map([[9, 57]]),
      },
      port,
    );
    cleanups.push(() => reflashed.close());
    await until('new reading', () => controller.readings.includes(57));

    const { entities, sensors } = controller.getState();
    assert.deepEqual(
      entities.map(({ name, value }) => ({ name, value })),
      [{ name: 'Water Level', value: 57 }],
    );
    assert.deepEqual(sensors, { 9: 57 });
  });

  it('keeps retrying a device that is down when the server starts', async () => {
    const port = await reservePort();
    const controller = new TestController(port);
    cleanups.push(() => controller.disconnect());

    const connected = controller.connect();
    // Long enough for several attempts at 25ms, 50ms, 100ms.
    await sleep(250);
    assert.equal(controller.getStatus(), 'offline');

    const device = await listen({}, port);
    cleanups.push(() => device.close());
    await connected;

    assert.equal(controller.getStatus(), 'online');
    assert.equal(device.connections, 1);
  });

  it('stops when the device rejects the API version for good', async () => {
    const device = await listen({ helloMajor: 99 });
    cleanups.push(() => device.close());
    const controller = new TestController(device.port);
    cleanups.push(() => controller.disconnect());

    await controller.connect();
    await sleep(400);

    assert.equal(controller.getStatus(), 'offline');
    assert.equal(device.connections, 1, 'no retry on a permanent error');
  });

  it('disconnect() halts the first-connect loop', async () => {
    const port = await reservePort();
    const controller = new TestController(port);

    const connected = controller.connect();
    await sleep(60);
    await controller.disconnect();
    await connected;

    const device = await listen({}, port);
    cleanups.push(() => device.close());
    await sleep(300);

    assert.equal(device.connections, 0);
    assert.equal(controller.getStatus(), 'offline');
  });
});
