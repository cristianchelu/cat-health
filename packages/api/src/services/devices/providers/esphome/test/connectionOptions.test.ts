import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';

import { FountainController } from '../FountainController.ts';
import {
  benchFakeEspHomeDevice,
  type FakeDeviceBench,
  type FakeDeviceBenchOptions,
} from '../../../../../../test/helpers/fakeEspHomeDevice.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../../../../../../test/helpers/testDb.ts';

const ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');

/* A connection the controller cannot make retries forever, so a broken
 * option shows up as a timeout. */
const CONNECTS = { timeout: 10_000 };

describe('ESPHome connection options', () => {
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

  const connected = async (
    options: Omit<FakeDeviceBenchOptions, 'type'> = {},
  ) => {
    const bench = await benchFakeEspHomeDevice(ctx, {
      type: 'water_fountain',
      ...options,
    });
    benches.push(bench);
    const controller = new FountainController(bench.row, bench.deps);
    await bench.connect(controller);
    return controller;
  };

  it('encrypts with the key the config names', CONNECTS, async () => {
    const controller = await connected({
      encryptionKey: ENCRYPTION_KEY,
      config: { encryptionKey: ENCRYPTION_KEY },
    });

    assert.equal(controller.getStatus(), 'online');
  });

  it(
    'dials the ESPHome API port when the config names none',
    CONNECTS,
    async () => {
      const controller = await connected({ listenPort: 6053 });

      assert.equal(controller.getStatus(), 'online');
    },
  );
});
