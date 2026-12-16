import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';

import { LitterController } from '../LitterController.ts';
import { getPetKitSnapshotBufferWithLiveFallback } from '../liveSnapshot.ts';
import type { Device, ProviderDeps } from '../../../types.ts';
import { testAccountDeps } from '../../../../../../test/helpers/accountDeps.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../../../../../../test/helpers/testDb.ts';
import type { PetKitLiveFeedDelegate } from '../liveFeedDelegate.ts';

let ctx: TestDbContext;

before(async () => {
  ctx = await createTestDb();
});

after(async () => {
  await destroyTestDb(ctx);
});

function createDeps(): ProviderDeps {
  return testAccountDeps(ctx);
}

function createLitterDevice(): Device {
  return {
    id: 7,
    name: 'T5 Litter',
    type: 'litterbox',
    provider_account_id: 1,
    external_id: '501',
    enabled: 1,
    config: {
      device_type: 't5',
      type: 1,
      type_code: 1,
      group_id: 1,
    },
    last_seen: null,
    status: null,
    created_at: Date.now(),
    updated_at: Date.now(),
  };
}

async function tinyJpeg(): Promise<Buffer> {
  return sharp({
    create: {
      width: 2,
      height: 2,
      channels: 3,
      background: { r: 10, g: 20, b: 30 },
    },
  })
    .jpeg()
    .toBuffer();
}

describe('liveSnapshot', () => {
  it('prefers a live JPEG over a missing cloud candidate', async () => {
    const jpeg = await tinyJpeg();

    const buffer = await getPetKitSnapshotBufferWithLiveFallback({
      deviceId: 7,
      candidate: null,
      apiBaseUrl: null,
      grabLiveFrame: async () => jpeg,
    });

    assert.equal(buffer, jpeg);
  });

  it('falls back to undefined when live grab returns null and no cloud candidate', async () => {
    const buffer = await getPetKitSnapshotBufferWithLiveFallback({
      deviceId: 7,
      candidate: null,
      apiBaseUrl: null,
      grabLiveFrame: async () => null,
    });

    assert.equal(buffer, undefined);
  });

  it('ignores live grab errors and falls back to cloud absence', async () => {
    const buffer = await getPetKitSnapshotBufferWithLiveFallback({
      deviceId: 7,
      candidate: null,
      apiBaseUrl: null,
      grabLiveFrame: async () => {
        throw new Error('peer failed');
      },
    });

    assert.equal(buffer, undefined);
  });
});

describe('LitterController live frame', () => {
  it('getSnapshotBuffer uses delegate grabLiveFrame when present', async () => {
    const jpeg = await tinyJpeg();
    const delegate: PetKitLiveFeedDelegate = {
      getLiveFeedSession: async () => null,
      stopLiveFeed: async () => {},
      exchangeLiveFeedSignal: async () => null,
      grabLiveFrame: async () => jpeg,
    };

    const controller = new LitterController(
      createLitterDevice(),
      createDeps(),
      { liveFeedDelegate: delegate },
    );
    await controller.connect();

    assert.equal(await controller.getSnapshotBuffer(), jpeg);
  });
});
