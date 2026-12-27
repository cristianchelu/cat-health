import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';
import { ServiceArgType } from 'esphome-client';

import {
  benchMockEspHomeDevice,
  type MockDeviceBench,
  type MockEspHomeDevice,
  type MockServiceCall,
} from '../../../../../../test/helpers/mockEspHomeDevice.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../../../../../../test/helpers/testDb.ts';
import type { ControlSurface } from '../../../control/types.ts';
import { LitterboxController } from '../LitterboxController.ts';

/** A box that holds one cat's weight and answers for it. */
const firmware = (device: MockEspHomeDevice, call: MockServiceCall) => {
  device.answer(call.callId, {
    success: true,
    data:
      call.name === 'get_cats'
        ? '{"match_tolerance":0.1,"cats":[{"id":1,"name":"Tigger","weight":3.9}]}'
        : undefined,
  });
};

/** The same box, doing something else with a weight it is sent. */
const onWeight =
  (answer: typeof firmware): typeof firmware =>
  (device, call) =>
    call.name === 'set_cat_weight'
      ? answer(device, call)
      : firmware(device, call);

describe('litterbox cats over the native API', () => {
  let ctx: TestDbContext;
  const benches: MockDeviceBench[] = [];

  before(async () => {
    ctx = await createTestDb();
  });

  afterEach(async () => {
    for (const bench of benches.splice(0)) await bench.close();
  });

  after(async () => {
    await destroyTestDb(ctx);
  });

  const box = async (onCall = firmware) => {
    const bench = await benchMockEspHomeDevice(ctx, {
      type: 'litterbox',
      services: [
        { key: 31, name: 'get_cats', args: [], supportsResponse: 2 },
        {
          key: 32,
          name: 'set_cat_weight',
          args: [
            { name: 'cat', type: ServiceArgType.INT },
            { name: 'weight', type: ServiceArgType.FLOAT },
          ],
          supportsResponse: 100,
        },
      ],
      onServiceCall: onCall,
    });
    benches.push(bench);
    const controller = new LitterboxController(bench.row, bench.deps);
    await bench.connect(controller);
    const surface = controller.controls();
    assert.ok(surface, 'expected the box to offer controls');
    return surface;
  };

  const write = async (surface: ControlSurface) => {
    await surface.roster?.();
    return surface.submit({
      kind: 'facet',
      facet: 'weight',
      externalPetId: 'Tigger',
      value: 4300,
    });
  };

  it('asks the box which cats it holds', async () => {
    const surface = await box();

    const roster = await surface.roster?.();

    assert.deepEqual(roster?.remotePets, [{ id: 'Tigger', name: 'Tigger' }]);
    assert.equal(roster?.facets.weight?.observed.get('Tigger'), 3900);
  });

  it('applies a weight the box accepts', async () => {
    const surface = await box();

    assert.deepEqual(await write(surface), { status: 'applied' });
  });

  it('fails a weight the box refuses, with its reason', async () => {
    const surface = await box(
      onWeight((device, { callId }) =>
        device.answer(callId, { success: false, errorMessage: 'no such cat' }),
      ),
    );

    assert.deepEqual(await write(surface), {
      status: 'failed',
      reason: 'rejected',
      message: 'no such cat',
    });
  });

  it('fails as offline when the box drops off before answering', async () => {
    const surface = await box(onWeight((device) => device.dropAll()));

    assert.deepEqual(await write(surface), {
      status: 'failed',
      reason: 'offline',
    });
  });
});
