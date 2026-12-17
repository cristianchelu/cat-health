import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it, mock } from 'node:test';
import { sql } from 'kysely';

import { FountainController } from '../FountainController.ts';
import {
  benchMockEspHomeDevice,
  type MockDeviceBench,
  type MockEntity,
} from '../../../../../../test/helpers/mockEspHomeDevice.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../../../../../../test/helpers/testDb.ts';

const CAMERA: MockEntity = { type: 'camera', key: 1, name: 'Camera' };

describe('FountainController camera flag', () => {
  let ctx: TestDbContext;
  const benches: MockDeviceBench[] = [];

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

  const bench = async (
    entities: MockEntity[],
    config: Record<string, unknown> = {},
  ) => {
    const created = await benchMockEspHomeDevice(ctx, {
      type: 'water_fountain',
      entities,
      config: { filterIntervalDays: 30, ...config },
    });
    benches.push(created);
    return created;
  };

  const storedConfig = async (id: number) => {
    const row = await ctx.db
      .selectFrom('device')
      .select('config')
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    return row.config;
  };

  /** What PATCH /devices/:id does: replace the whole column. */
  const replaceConfig = (id: number, config: Record<string, unknown>) =>
    ctx.db.updateTable('device').set({ config }).where('id', '=', id).execute();

  it('advertises a camera remembered in the config before connecting', async () => {
    const { row, deps } = await bench([], { hasCamera: true });

    const controller = new FountainController(row, deps);

    assert.equal(controller.getState().hasCamera, true);
  });

  it('advertises no camera before one has been seen', async () => {
    const { row, deps } = await bench([]);

    const controller = new FountainController(row, deps);

    assert.equal(controller.getState().hasCamera, undefined);
  });

  it('remembers a listed camera in the stored config', async () => {
    const { row, deps, connect } = await bench([CAMERA]);
    const controller = new FountainController(row, deps);

    await connect(controller);

    assert.equal(controller.getState().hasCamera, true);
    assert.deepEqual(await storedConfig(row.id), {
      ...row.config,
      hasCamera: true,
    });
  });

  it('keeps a config edit made after the controller loaded its config', async () => {
    const { row, deps, connect } = await bench([CAMERA]);
    const controller = new FountainController(row, deps);
    const edited = { ...row.config, filterIntervalDays: 45 };
    await replaceConfig(row.id, edited);

    await connect(controller);

    assert.deepEqual(await storedConfig(row.id), {
      ...edited,
      hasCamera: true,
    });
  });

  it('stays connected when the flag cannot be saved', async () => {
    const { row, deps, connect } = await bench([CAMERA]);
    const controller = new FountainController(row, deps);
    await sql`
      create trigger refuse_config before update of config on device
      begin select raise(abort, 'config is read-only'); end
    `.execute(ctx.db);
    const logged = mock.method(console, 'error', () => {});

    try {
      await connect(controller);

      assert.equal(controller.getStatus(), 'online');
      assert.equal(controller.getState().hasCamera, true);
    } finally {
      logged.mock.restore();
      await sql`drop trigger refuse_config`.execute(ctx.db);
    }
  });
});
