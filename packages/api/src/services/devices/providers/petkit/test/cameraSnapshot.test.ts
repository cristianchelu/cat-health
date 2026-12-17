import assert from 'node:assert/strict';
import { createCipheriv } from 'node:crypto';
import { after, before, describe, it, type TestContext } from 'node:test';

import { LitterController } from '../LitterController.ts';
import type { PetKitLiveFeedDelegate } from '../liveFeedDelegate.ts';
import { getPetKitSnapshotBufferWithLiveFallback } from '../liveSnapshot.ts';
import type { PetKitSnapshotCandidate } from '../snapshotCandidate.ts';
import type { Device } from '../../../types.ts';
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

const GATEWAY = 'https://api.eu-pet.com/latest/';
const AES_KEY = '0123456789abcdef';
const PREVIEW = Buffer.from('the cloud preview');
const LIVE_FRAME = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

/** How PetKit stores a media file: AES-128-CBC under the record's key, with an IV of sixteen 'a's. */
function encryptedAsPetKit(plain: Buffer): Buffer {
  const cipher = createCipheriv(
    'aes-128-cbc',
    Buffer.from(AES_KEY),
    Buffer.alloc(16, 'a'),
  );
  return Buffer.concat([cipher.update(plain), cipher.final()]);
}

/** Answers every fetch with the encrypted preview, and returns the URLs asked for. */
function serveEncryptedPreview(t: TestContext): string[] {
  const requested: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    requested.push(input instanceof Request ? input.url : String(input));
    return new Response(new Uint8Array(encryptedAsPetKit(PREVIEW)));
  });
  return requested;
}

function litterDevice(): Device {
  return {
    id: 7,
    name: 'T5 Litter',
    type: 'litterbox',
    provider_account_id: 1,
    external_id: '70301',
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

function grabbingDelegate(
  grabLiveFrame: PetKitLiveFeedDelegate['grabLiveFrame'],
): PetKitLiveFeedDelegate {
  return {
    getLiveFeedSession: async () => null,
    stopLiveFeed: async () => {},
    exchangeLiveFeedSignal: async () => null,
    grabLiveFrame,
  };
}

async function connectedLitterBox(
  options: {
    candidate?: PetKitSnapshotCandidate;
    liveFeedDelegate?: PetKitLiveFeedDelegate;
  } = {},
) {
  const controller = new LitterController(
    litterDevice(),
    testAccountDeps(ctx),
    options.liveFeedDelegate
      ? { liveFeedDelegate: options.liveFeedDelegate }
      : undefined,
  );
  await controller.connect();
  if (options.candidate) {
    controller.setSnapshotCandidate(options.candidate, GATEWAY);
  }
  return controller;
}

describe('PetKit camera snapshot', () => {
  it('shows nothing while no media candidate is cached', async () => {
    const controller = await connectedLitterBox();

    assert.equal(await controller.getSnapshotBuffer(), undefined);
  });

  it("fetches a preview the cloud gives as a path from the account's gateway", async (t) => {
    const requested = serveEncryptedPreview(t);
    const controller = await connectedLitterBox({
      candidate: { imageUrl: '/t5/preview/70301.jpg', aesKey: AES_KEY },
    });

    await controller.getSnapshotBuffer();

    assert.deepEqual(
      requested.map((url) => (URL.canParse(url) ? new URL(url).origin : url)),
      ['https://api.eu-pet.com'],
    );
  });

  it('falls back to the decrypted cloud preview when the live grab has no frame', async (t) => {
    serveEncryptedPreview(t);
    const controller = await connectedLitterBox({
      candidate: {
        imageUrl: 'https://media.example.com/70301.jpg',
        aesKey: AES_KEY,
      },
      liveFeedDelegate: grabbingDelegate(async () => null),
    });

    assert.deepEqual(await controller.getSnapshotBuffer(), PREVIEW);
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

  it('shows the live frame when the delegate grabs one', async () => {
    const controller = await connectedLitterBox({
      liveFeedDelegate: grabbingDelegate(async () => LIVE_FRAME),
    });

    assert.equal(await controller.getSnapshotBuffer(), LIVE_FRAME);
  });
});
