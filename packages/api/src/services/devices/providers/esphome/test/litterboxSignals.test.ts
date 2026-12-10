import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';
import {
  DEVICE_SIGNAL_KEYS,
  scoreDeviceSignal,
  type DeviceSignal,
} from 'shared';

import { LitterboxController } from '../LitterboxController.ts';
import {
  benchFakeEspHomeDevice,
  type FakeDeviceBench,
  type FakeEntity,
  type FakeState,
} from '../../../../../../test/helpers/fakeEspHomeDevice.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../../../../../../test/helpers/testDb.ts';

const REMAINING: FakeEntity = {
  type: 'sensor',
  key: 51,
  name: 'Litter Remaining',
};
const LEVEL: FakeEntity = { type: 'sensor', key: 52, name: 'Litter Level' };
const FULL: FakeEntity = {
  type: 'number',
  key: 53,
  name: 'Full Litter Weight',
};
const WASTE: FakeEntity = { type: 'sensor', key: 54, name: 'Waste Weight' };

interface BoxOptions {
  /** Older firmware exposes the weight but no percentage. */
  reportsLevel?: boolean;
  config?: Record<string, unknown>;
  /** The state dump the box sends on connect. */
  states?: Array<[FakeEntity, FakeState]>;
}

describe('LitterboxController signals', () => {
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

  const connectedBox = async ({
    reportsLevel = true,
    config = {},
    states = [],
  }: BoxOptions = {}) => {
    const bench = await benchFakeEspHomeDevice(ctx, {
      type: 'litterbox',
      config,
      entities: reportsLevel
        ? [REMAINING, FULL, WASTE, LEVEL]
        : [REMAINING, FULL, WASTE],
      states: new Map(states.map(([entity, state]) => [entity.key, state])),
    });
    benches.push(bench);
    const controller = new LitterboxController(bench.row, bench.deps);
    await bench.connect(controller);
    return controller;
  };

  const find = (controller: LitterboxController, key: string) =>
    controller.getSignals().find((entry) => entry.key === key);

  /** Asserts the litter row is there, and hands it back typed. */
  const litter = (controller: LitterboxController): DeviceSignal => {
    const signal = find(controller, DEVICE_SIGNAL_KEYS.LITTER_REMAINING);
    assert.ok(signal, 'expected a litter remaining signal');
    return signal;
  };

  describe('litter remaining', () => {
    /* A number nobody has typed into publishes its protobuf default, zero,
     * which the wire elides. */
    it('is withheld entirely until a full weight is set', async () => {
      const controller = await connectedBox({
        states: [
          [REMAINING, 2.4],
          [FULL, 0],
          [LEVEL, Number.NaN],
        ],
      });

      assert.equal(
        find(controller, DEVICE_SIGNAL_KEYS.LITTER_REMAINING),
        undefined,
      );
    });

    it('is withheld when neither the box nor the config states a capacity', async () => {
      const controller = await connectedBox({ states: [[REMAINING, 2.4]] });

      assert.equal(
        find(controller, DEVICE_SIGNAL_KEYS.LITTER_REMAINING),
        undefined,
      );
    });

    it('reads the litter left in kilograms', async () => {
      const controller = await connectedBox({
        states: [
          [REMAINING, 2.5],
          [FULL, 4],
        ],
      });

      assert.deepEqual(litter(controller).value, {
        kind: 'number',
        value: 2.5,
        unit: 'kg',
        decimals: 1,
      });
    });

    it('prefers the reported percentage over dividing the weight itself', async () => {
      const controller = await connectedBox({
        states: [
          [REMAINING, 2.4],
          [FULL, 4],
          [LEVEL, 48],
        ],
      });

      assert.deepEqual(litter(controller).display, { kind: 'bar', fill: 0.48 });
    });

    it('divides the weight when the firmware reports no percentage', async () => {
      const controller = await connectedBox({
        reportsLevel: false,
        states: [
          [REMAINING, 3],
          [FULL, 4],
        ],
      });

      assert.deepEqual(litter(controller).display, { kind: 'bar', fill: 0.75 });
    });

    it('falls back to the configured capacity when the box states none', async () => {
      const controller = await connectedBox({
        reportsLevel: false,
        config: { litterFullKg: 5 },
        states: [[REMAINING, 1]],
      });

      assert.deepEqual(litter(controller).display, { kind: 'bar', fill: 0.2 });
    });

    it('scores the share of a full box, not the kilograms left', async () => {
      const deep = await connectedBox({
        states: [
          [REMAINING, 1.5],
          [FULL, 12],
          [LEVEL, 12.5],
        ],
      });
      const shallow = await connectedBox({
        states: [
          [REMAINING, 1.5],
          [FULL, 2],
          [LEVEL, 75],
        ],
      });

      assert.equal(scoreDeviceSignal(litter(deep)).tone, 'soon');
      assert.equal(scoreDeviceSignal(litter(shallow)).tone, 'calm');
    });
  });

  describe('waste since scoop', () => {
    it('scores the waste against the configured threshold', async () => {
      const controller = await connectedBox({
        config: { wasteThresholdG: 500 },
        states: [[WASTE, 250]],
      });

      assert.deepEqual(
        find(controller, DEVICE_SIGNAL_KEYS.WASTE_SINCE_SCOOP)?.severity,
        { kind: 'ratio', value: 0.5 },
      );
    });
  });
});
