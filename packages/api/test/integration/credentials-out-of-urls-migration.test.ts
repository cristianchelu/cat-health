import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { up } from '../../src/database/migrations/202612151200_credentials_out_of_urls.ts';
import {
  insertDevice,
  insertProviderAccount,
  storedConfig,
} from '../helpers/fixtures.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

describe('moving credentials out of stored URLs', () => {
  let ctx: TestDbContext;
  let brokerId: number;
  let cameraId: number;
  let keyedCameraId: number;
  let plainBrokerId: number;
  let percentCameraId: number;
  let thinginoCameraId: number;
  let inferenceId: number;

  // `createTestDb` has already run the migration on an empty database, so these
  // rows stand for ones stored before it.
  before(async () => {
    ctx = await createTestDb();
    brokerId = (
      await insertProviderAccount(ctx.db, {
        provider: 'mqtt',
        config: {
          url: 'mqtt://hub:s%40cret@broker.lan:1883',
          username: 'old',
        },
      })
    ).id;
    plainBrokerId = (
      await insertProviderAccount(ctx.db, {
        provider: 'mqtt',
        config: { url: 'mqtt://broker.lan:1883', username: 'me@example.com' },
      })
    ).id;
    const cameras = await insertProviderAccount(ctx.db, { provider: 'camera' });
    cameraId = (
      await insertDevice(ctx.db, {
        provider_account_id: cameras.id,
        external_id: 'cam-1',
        type: 'camera',
        config: { snapshotUrl: 'http://admin:pw123@cam.lan/snap.jpg' },
      })
    ).id;
    keyedCameraId = (
      await insertDevice(ctx.db, {
        provider_account_id: cameras.id,
        external_id: 'cam-2',
        type: 'camera',
        config: {
          snapshotUrl: 'http://admin:pw123@cam.lan/snap.jpg',
          snapshotAuth: 'viewer:kept',
        },
      })
    ).id;
    percentCameraId = (
      await insertDevice(ctx.db, {
        provider_account_id: cameras.id,
        external_id: 'cam-3',
        type: 'camera',
        config: { snapshotUrl: 'http://admin:50%off@x@cam.lan/snap.jpg' },
      })
    ).id;
    const thingino = await insertProviderAccount(ctx.db, {
      provider: 'thingino',
    });
    thinginoCameraId = (
      await insertDevice(ctx.db, {
        provider_account_id: thingino.id,
        external_id: 'thingino-1',
        type: 'camera',
        config: { origin: 'http://root:pw@cam.lan', token: 'api-token' },
      })
    ).id;
    inferenceId = (
      await insertProviderAccount(ctx.db, {
        provider: 'inference',
        config: { api_key: 'key', base_url: 'https://user:pw@ai.example/v1' },
      })
    ).id;
    await up(ctx.db);
  });

  after(async () => {
    await destroyTestDb(ctx);
  });

  it('moves a broker URL’s credentials into the username and password', async () => {
    assert.deepEqual(await storedConfig(ctx.db, 'provider_account', brokerId), {
      url: 'mqtt://broker.lan:1883',
      username: 'hub',
      password: 's@cret',
    });
  });

  it('moves a snapshot URL’s credentials into snapshotAuth', async () => {
    assert.deepEqual(await storedConfig(ctx.db, 'device', cameraId), {
      snapshotUrl: 'http://cam.lan/snap.jpg',
      snapshotAuth: 'admin:pw123',
    });
  });

  it('keeps a snapshotAuth already stored', async () => {
    assert.deepEqual(await storedConfig(ctx.db, 'device', keyedCameraId), {
      snapshotUrl: 'http://cam.lan/snap.jpg',
      snapshotAuth: 'viewer:kept',
    });
  });

  it('leaves a broker whose URL carries no credentials as it is', async () => {
    assert.deepEqual(
      await storedConfig(ctx.db, 'provider_account', plainBrokerId),
      {
        url: 'mqtt://broker.lan:1883',
        username: 'me@example.com',
      },
    );
  });

  it('keeps a % in a stored password as it was typed', async () => {
    const stored = await storedConfig(ctx.db, 'device', percentCameraId);
    assert.equal(stored.snapshotAuth, 'admin:50%off@x');
  });

  it('drops credentials from a Thingino camera address', async () => {
    assert.deepEqual(await storedConfig(ctx.db, 'device', thinginoCameraId), {
      origin: 'http://cam.lan/',
      token: 'api-token',
    });
  });

  it('drops credentials from an inference service address', async () => {
    assert.deepEqual(
      await storedConfig(ctx.db, 'provider_account', inferenceId),
      {
        api_key: 'key',
        base_url: 'https://ai.example/v1',
      },
    );
  });
});
