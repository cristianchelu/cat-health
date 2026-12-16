import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { LitterController } from '../LitterController.ts';
import { resolvePetKitMediaUrl } from '../cameraSnapshot.ts';
import type { Device, ProviderDeps } from '../../../types.ts';
import { testAccountDeps } from '../../../../../../test/helpers/accountDeps.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../../../../../../test/helpers/testDb.ts';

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

describe('cameraSnapshot', () => {
  it('resolvePetKitMediaUrl leaves absolute URLs unchanged', () => {
    assert.equal(
      resolvePetKitMediaUrl(
        'https://example.com/preview.jpg',
        'https://api.petkit.com',
      ),
      'https://example.com/preview.jpg',
    );
  });

  it('resolvePetKitMediaUrl resolves relative URLs against the API base', () => {
    assert.equal(
      resolvePetKitMediaUrl('/feeder/cloud/image', 'https://api.petkit.com'),
      'https://api.petkit.com/feeder/cloud/image',
    );
  });
});

describe('LitterController camera', () => {
  it('getSnapshotBuffer returns undefined when no media candidate is cached', async () => {
    const controller = new LitterController(createLitterDevice(), createDeps());
    await controller.connect();

    const buffer = await controller.getSnapshotBuffer();
    assert.equal(buffer, undefined);
  });
});
