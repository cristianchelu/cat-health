import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import type { Device } from '../../src/database/types/DeviceTable.ts';
import { EventBus } from '../../src/services/devices/EventBus.ts';
import type {
  Camera,
  DeviceDirectory,
} from '../../src/services/devices/types.ts';
import {
  EventMediaCoordinator,
  MAX_CAPTURE_MS,
  PENDING_TTL_MS,
} from '../../src/services/media/EventMediaCoordinator.ts';
import {
  MediaManager,
  type PendingMedia,
} from '../../src/services/media/MediaManager.ts';
import {
  insertDevice,
  insertPet,
  insertProviderAccount,
  insertWaterIntakeEvent,
} from '../helpers/fixtures.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

/** One turn of the event loop: whatever is already runnable gets to run. */
const turn = () => new Promise((resolve) => setImmediate(resolve));

/** Lets the coordinator's reaction to what was just published run to its end. */
const settle = async () => {
  await turn();
  await turn();
};

/**
 * A camera, and a snapshot step that drops one file into `dir` per frame in
 * place of shaping the camera's picture. It writes synchronously so the mocked
 * timers stay the only clock a test has to drive; removing a frame takes a
 * turn, as unlinking a real file does.
 */
function fakeSnapshots(deviceId: number, dir: string) {
  let taken = 0;
  const camera: Camera = {
    deviceId,
    connect: async () => {},
    disconnect: async () => {},
    getStatus: () => 'online',
    getSnapshotBuffer: async () => undefined,
  };
  const takeSnapshot = async (): Promise<PendingMedia> => {
    taken += 1;
    const path = join(dir, `frame-${taken}.jpg`);
    writeFileSync(path, 'jpeg');
    return {
      path,
      metadata: {},
      cleanup: async () => {
        await turn();
        rmSync(path, { force: true });
      },
    };
  };
  return { camera, takeSnapshot, taken: () => taken };
}

describe('event media capture', () => {
  let ctx: TestDbContext;
  let bus: EventBus;
  let coordinator: EventMediaCoordinator;
  let fountain: Device;
  let frames: ReturnType<typeof fakeSnapshots>;
  let tempRoot: string;
  let mediaRoot: string;
  const previous = {
    media: process.env.MEDIA_PATH,
    temp: process.env.MEDIA_TEMP_PATH,
  };

  const activity = (topic: 'start' | 'end') =>
    bus.publish(`device.activity.${topic}`, {
      deviceId: fountain.id,
      timestamp: new Date(),
    });

  const deviceEvent = (eventId: number) =>
    bus.publish('device.event', {
      deviceId: fountain.id,
      eventId,
      type: 'water_intake',
      data: {},
      timestamp: new Date(),
    });

  /** How each file linked to the event relates to it, oldest first. */
  const linkedRelations = async (eventId: number) => {
    const links = await ctx.db
      .selectFrom('media_link')
      .where('entity_id', '=', String(eventId))
      .orderBy('media_id')
      .select('relation')
      .execute();
    return links.map((link) => link.relation);
  };

  /** Moves the clock a second at a time, as the fountain's one-second loop sees it. */
  const advance = async (ms: number) => {
    for (let elapsed = 0; elapsed < ms; elapsed += 1000) {
      mock.timers.tick(1000);
      await settle();
    }
  };

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'cat-health-temp-'));
    mediaRoot = await mkdtemp(join(tmpdir(), 'cat-health-media-'));
    process.env.MEDIA_TEMP_PATH = tempRoot;
    process.env.MEDIA_PATH = mediaRoot;

    ctx = await createTestDb();
    const account = await insertProviderAccount(ctx.db);
    fountain = await insertDevice(ctx.db, {
      provider_account_id: account.id,
      type: 'water_fountain',
      external_id: 'fountain',
    });
    const cameraDevice = await insertDevice(ctx.db, {
      provider_account_id: account.id,
      type: 'camera',
      external_id: 'camera',
    });
    await ctx.db
      .insertInto('device_camera')
      .values({
        device_id: fountain.id,
        camera_id: cameraDevice.id,
        config: {
          acquisitionTypes: ['snapshot'],
          snapshot: { intervalSec: 1, firstFrameDelaySec: 1 },
        },
      })
      .execute();

    frames = fakeSnapshots(cameraDevice.id, tempRoot);
    const directory: DeviceDirectory = {
      instantiateController: async (deviceId) =>
        deviceId === cameraDevice.id ? frames.camera : undefined,
    };
    bus = new EventBus();
    coordinator = new EventMediaCoordinator(
      ctx.db,
      bus,
      new MediaManager(ctx.db),
      directory,
      frames.takeSnapshot,
    );
    await coordinator.initialize();
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  });

  afterEach(async () => {
    await coordinator.shutdown();
    mock.timers.reset();
    await destroyTestDb(ctx);
    process.env.MEDIA_TEMP_PATH = previous.temp;
    process.env.MEDIA_PATH = previous.media;
    await rm(tempRoot, { recursive: true, force: true });
    await rm(mediaRoot, { recursive: true, force: true });
  });

  it('links the frames of an activity to the event that claims them', async () => {
    const pet = await insertPet(ctx.db);
    const event = await insertWaterIntakeEvent(ctx.db, {
      pet_id: pet.id,
      device_id: fountain.id,
      amount: 20,
    });
    activity('start');
    await settle();
    await advance(2000);
    activity('end');

    const ready = once(bus, 'device.event.media_ready');
    deviceEvent(event.id);
    await ready;

    assert.deepEqual(await linkedRelations(event.id), [
      'snapshot',
      'timelapse',
    ]);
    assert.deepEqual(readdirSync(tempRoot), []);
  });

  it('discards the frames of an activity no event claims', async () => {
    activity('start');
    await settle();
    await advance(2000);
    activity('end');

    await advance(PENDING_TTL_MS);

    assert.equal(frames.taken(), 2);
    assert.deepEqual(readdirSync(tempRoot), []);
  });

  it('ends the capture of an activity that never reports its end', async () => {
    activity('start');
    await settle();

    await advance(MAX_CAPTURE_MS);
    const takenByTheLimit = frames.taken();
    await advance(PENDING_TTL_MS);

    assert.equal(frames.taken(), takenByTheLimit);
    assert.deepEqual(readdirSync(tempRoot), []);
  });

  describe('when an event lands while the next activity sets up', () => {
    let eventId: number;

    // The next drink begins, and the event of the one before it arrives
    // before that drink's capture is in place.
    beforeEach(async () => {
      const pet = await insertPet(ctx.db);
      const event = await insertWaterIntakeEvent(ctx.db, {
        pet_id: pet.id,
        device_id: fountain.id,
        amount: 20,
      });
      eventId = event.id;
      activity('start');
      await settle();
      await advance(1000);
      activity('end');

      activity('start');
      const ready = once(bus, 'device.event.media_ready');
      deviceEvent(eventId);
      await ready;
    });

    it('gives the event the frames of its own activity', async () => {
      assert.deepEqual(await linkedRelations(eventId), ['snapshot']);
    });

    it('leaves the next activity a capture its end still stops', async () => {
      await advance(2000);
      activity('end');
      const takenByTheEnd = frames.taken();
      await advance(PENDING_TTL_MS);

      assert.equal(takenByTheEnd, 3);
      assert.equal(frames.taken(), takenByTheEnd);
      assert.deepEqual(readdirSync(tempRoot), []);
    });
  });

  it('leaves one capture running when two activities start at once', async () => {
    activity('start');
    await settle();
    await advance(1000);

    activity('start');
    activity('start');
    await settle();
    activity('end');
    await advance(10_000);

    assert.equal(frames.taken(), 1);
  });
});
