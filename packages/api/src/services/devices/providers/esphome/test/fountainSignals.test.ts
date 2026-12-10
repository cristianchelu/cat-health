import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';
import { DEVICE_SIGNAL_KEYS } from 'shared';

import { FountainController } from '../FountainController.ts';
import {
  benchFakeEspHomeDevice,
  type FakeDeviceBench,
  type FakeEntity,
} from '../../../../../../test/helpers/fakeEspHomeDevice.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../../../../../../test/helpers/testDb.ts';

const WATER_LEVEL_KEY = 42;
const BOWL_MISSING_KEY = 43;

const WATER_LEVEL: FakeEntity = {
  type: 'sensor',
  key: WATER_LEVEL_KEY,
  name: 'Water Level',
};
const BOWL_MISSING: FakeEntity = {
  type: 'binary_sensor',
  key: BOWL_MISSING_KEY,
  name: 'Bowl Missing',
};

describe('FountainController signals', () => {
  let ctx: TestDbContext;
  const benches: FakeDeviceBench[] = [];

  before(async () => {
    ctx = await createTestDb();
  });

  afterEach(async () => {
    for (const bench of benches.splice(0)) {
      await bench.close();
    }
  });

  after(async () => {
    await destroyTestDb(ctx);
  });

  const connectedFountain = async (
    entities: FakeEntity[] = [WATER_LEVEL, BOWL_MISSING],
    config: Record<string, unknown> = {},
  ) => {
    const bench = await benchFakeEspHomeDevice(ctx, {
      type: 'water_fountain',
      entities,
      config,
    });
    benches.push(bench);
    const controller = new FountainController(bench.row, bench.deps);
    await bench.connect(controller);
    return { controller, device: bench.device };
  };

  const signal = (controller: FountainController, key: string) =>
    controller.getSignals().find((entry) => entry.key === key);

  describe('water level', () => {
    it('reports the last published level, rounded', async () => {
      const { controller, device } = await connectedFountain();
      await device.publish(WATER_LEVEL_KEY, 83.37821960449219);

      assert.deepEqual(
        signal(controller, DEVICE_SIGNAL_KEYS.WATER_LEVEL)?.value,
        { kind: 'percent', value: 83 },
      );
    });

    it('reads unknown, not empty, when the bowl is off its scale', async () => {
      const { controller, device } = await connectedFountain();
      await device.publish(WATER_LEVEL_KEY, 83.37821960449219);
      await device.publish(WATER_LEVEL_KEY, Number.NaN);

      const level = signal(controller, DEVICE_SIGNAL_KEYS.WATER_LEVEL);
      assert.ok(level);
      assert.deepEqual(level.value, { kind: 'none' });
      assert.deepEqual(level.display, { kind: 'none' });
      assert.equal(level.severity, undefined);
    });

    it('reads unknown before any reading has arrived', async () => {
      const { controller } = await connectedFountain();

      assert.deepEqual(
        signal(controller, DEVICE_SIGNAL_KEYS.WATER_LEVEL)?.value,
        { kind: 'none' },
      );
    });

    it('recovers the live reading once the bowl is back', async () => {
      const { controller, device } = await connectedFountain();
      await device.publish(WATER_LEVEL_KEY, 83.37821960449219);
      await device.publish(WATER_LEVEL_KEY, Number.NaN);
      await device.publish(WATER_LEVEL_KEY, 12.5);

      assert.deepEqual(
        signal(controller, DEVICE_SIGNAL_KEYS.WATER_LEVEL)?.value,
        { kind: 'percent', value: 13 },
      );
    });
  });

  describe('bowl presence', () => {
    it('explains the missing level while the bowl is off', async () => {
      const { controller, device } = await connectedFountain();
      await device.publish(BOWL_MISSING_KEY, true);

      const missing = signal(controller, DEVICE_SIGNAL_KEYS.BOWL_MISSING);
      assert.ok(missing);
      assert.deepEqual(missing.value, {
        kind: 'text',
        key: 'devices.signals.values.bowl_removed',
      });
      assert.deepEqual(missing.severity, { kind: 'flag', value: 1 });
    });

    it('stays quiet once the bowl is back in place', async () => {
      const { controller, device } = await connectedFountain();
      await device.publish(BOWL_MISSING_KEY, true);
      await device.publish(BOWL_MISSING_KEY, false);

      assert.equal(
        signal(controller, DEVICE_SIGNAL_KEYS.BOWL_MISSING),
        undefined,
      );
    });

    it('says nothing on a device without the sensor', async () => {
      const { controller, device } = await connectedFountain([WATER_LEVEL]);
      await device.publish(WATER_LEVEL_KEY, 50);

      assert.equal(
        signal(controller, DEVICE_SIGNAL_KEYS.BOWL_MISSING),
        undefined,
      );
    });
  });

  describe('filter life', () => {
    it('draws the countdown against the configured interval when the device states none', async () => {
      const filterRemaining: FakeEntity = {
        type: 'sensor',
        key: 44,
        name: 'Filter Days Remaining',
      };
      const { controller, device } = await connectedFountain(
        [filterRemaining],
        { filterIntervalDays: 30 },
      );
      await device.publish(filterRemaining.key, 15);

      assert.deepEqual(
        signal(controller, DEVICE_SIGNAL_KEYS.FILTER_LIFE)?.display,
        { kind: 'bar', fill: 0.5 },
      );
    });
  });
});
