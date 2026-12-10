import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';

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

describe('ESPHome entity state', () => {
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

  const connected = async (entities: FakeEntity[]) => {
    const bench = await benchFakeEspHomeDevice(ctx, {
      type: 'water_fountain',
      entities,
    });
    benches.push(bench);
    const controller = new FountainController(bench.row, bench.deps);
    await bench.connect(controller);
    return { controller, device: bench.device };
  };

  const listed = async (entity: FakeEntity) => {
    const { controller } = await connected([entity]);
    const [dto] = controller.getState().entities;
    assert.ok(dto, 'expected the entity in state');
    return dto;
  };

  describe('entity list', () => {
    it('derives id and objectId from the name when firmware elides object_id', async () => {
      const dto = await listed({ type: 'sensor', key: 1, name: 'Water Level' });

      assert.equal(dto.id, 'water_level');
      assert.equal(dto.objectId, 'water_level');
    });

    it('keeps a transmitted object_id verbatim', async () => {
      const dto = await listed({
        type: 'sensor',
        key: 2,
        name: 'Water Level',
        objectId: 'custom_object_id',
      });

      assert.equal(dto.id, 'custom_object_id');
      assert.equal(dto.objectId, 'custom_object_id');
    });

    it('carries a number entity bounds as min and max', async () => {
      const dto = await listed({
        type: 'number',
        key: 3,
        name: 'Calibration Known Weight',
        fields: { minValue: 1000, maxValue: 10000, step: 100 },
      });

      assert.equal(dto.min, 1000);
      assert.equal(dto.max, 10000);
      assert.equal(dto.step, 100);
    });
  });

  describe('readings', () => {
    const SELECT: FakeEntity = {
      type: 'select',
      key: 11,
      name: 'Mode',
      fields: { options: ['Eco', 'Normal'] },
    };
    const TEXT_SENSOR: FakeEntity = {
      type: 'text_sensor',
      key: 12,
      name: 'Firmware',
    };
    const TEXT: FakeEntity = { type: 'text', key: 13, name: 'Greeting' };

    const readingAfter = async (
      entity: FakeEntity,
      ...states: Array<string | null>
    ): Promise<unknown> => {
      const { controller, device } = await connected([entity]);
      for (const state of states) {
        await device.publish(entity.key, state);
      }
      return controller.getState().sensors[entity.key];
    };

    it('records the selected option of a select', async () => {
      assert.equal(await readingAfter(SELECT, 'Eco'), 'Eco');
    });

    it('records a text sensor state', async () => {
      assert.equal(await readingAfter(TEXT_SENSOR, '2026.9.1'), '2026.9.1');
    });

    it('records a text state', async () => {
      assert.equal(await readingAfter(TEXT, 'hello'), 'hello');
    });

    it('reads an empty string state, which the wire elides, as empty', async () => {
      assert.equal(await readingAfter(TEXT_SENSOR, '2026.9.1', ''), '');
    });

    it('reads a missing state as unknown', async () => {
      assert.equal(await readingAfter(SELECT, 'Eco', null), undefined);
    });
  });
});
