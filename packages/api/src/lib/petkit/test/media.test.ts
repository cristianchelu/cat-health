import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';

import { decryptPetKitData } from '../media/decrypt.ts';
import { downloadAndDecryptPetKitMedia } from '../media/downloadDecryptMedia.ts';
import { indexFeederMedia, indexLitterMedia } from '../media/mediaIndex.ts';
import {
  PetKitRecordType,
  type PetKitFeederMediaRecords,
  type PetKitLitterMediaRecord,
} from '../media/types.ts';

const RECORD_TIME = 1_767_225_600;
const DEVICE_ID = 70_001;
const EVENT_ID_EAT = '70002_1767225600';
const EVENT_ID_TOILETING = '70001_1767225600';
const IMG_URL = 'http://example.com/image.jpg';
const AES_KEY = 'mock-aes-key-016';

/**
 * Ciphertexts made once with node:crypto's AES-128-CBC under `AES_KEY` and
 * PetKit's IV of sixteen 0x61 bytes. The second was encrypted with padding
 * off, so its last block ends in plain text rather than PKCS7 padding.
 */
const PADDED_PLAINTEXT = 'A mock snapshot, not a real one.!';
const PADDED_CIPHERTEXT = Buffer.from(
  'f98019f19d5c858dcd4340b32492fe58bf3eef94359b65965daf09a006537bc715bfb7a6655d1f4153f5f70d8edc42d3',
  'hex',
);
const UNPADDED_PLAINTEXT = 'Mock frame whose tail pads wrong';
const UNPADDED_CIPHERTEXT = Buffer.from(
  '18af686e6cf48884612ec6a61ce789c8676caff6605e784e7f4dc2d59106dd73',
  'hex',
);
const TRAILING_ONE_PLAINTEXT = Buffer.from('Mock frame ending in 0x01 \x01');
const TRAILING_ONE_CIPHERTEXT = Buffer.from(
  'a0dc52e03d94a0ddc7ef85127a0b7b4551023df888f80b2435a7a421f1a49590',
  'hex',
);

describe('PetKit media decrypt', () => {
  it('decrypts a file and strips its padding', () => {
    const decrypted = decryptPetKitData(PADDED_CIPHERTEXT, AES_KEY);
    assert.equal(decrypted.toString('utf8'), PADDED_PLAINTEXT);
  });

  it('keeps a file whose last block is not PKCS7 padding', () => {
    const decrypted = decryptPetKitData(UNPADDED_CIPHERTEXT, AES_KEY);
    assert.equal(decrypted.toString('utf8'), UNPADDED_PLAINTEXT);
  });

  it('strips the padding once, keeping a last byte that looks like padding', () => {
    const decrypted = decryptPetKitData(TRAILING_ONE_CIPHERTEXT, AES_KEY);
    assert.deepEqual(decrypted, TRAILING_ONE_PLAINTEXT);
  });
});

describe('PetKit media index', () => {
  it('indexes a feeder eat record with its picture and key', () => {
    const records: PetKitFeederMediaRecords = {
      eat: [
        {
          items: [
            {
              eventId: EVENT_ID_EAT,
              aesKey: AES_KEY,
              preview: IMG_URL,
              timestamp: RECORD_TIME,
            },
          ],
        },
      ],
    };

    const mediaFiles = indexFeederMedia({
      deviceId: DEVICE_ID,
      records,
    });

    assert.deepEqual(
      mediaFiles.map((file) => [
        file.eventType,
        file.image,
        file.aesKey,
        file.timestamp,
      ]),
      [[PetKitRecordType.EAT, IMG_URL, AES_KEY, RECORD_TIME]],
    );
  });

  it('dates a feeder record that carries only its completion time', () => {
    const mediaFiles = indexFeederMedia({
      deviceId: DEVICE_ID,
      records: {
        feed: [
          {
            items: [
              {
                eventId: EVENT_ID_EAT,
                aesKey: AES_KEY,
                preview: IMG_URL,
                completedAt: RECORD_TIME + 100,
              },
            ],
          },
        ],
      },
    });

    assert.deepEqual(
      mediaFiles.map((file) => file.timestamp),
      [RECORD_TIME + 100],
    );
  });

  it('skips feeder records without event id or aes key', () => {
    const records: PetKitFeederMediaRecords = {
      eat: [
        {
          items: [{ preview: IMG_URL, timestamp: RECORD_TIME }],
        },
      ],
    };

    assert.deepEqual(
      indexFeederMedia({
        deviceId: DEVICE_ID,
        records,
      }),
      [],
    );
  });

  it('indexes litter toileting records and waste-check images', () => {
    const records: PetKitLitterMediaRecord[] = [
      {
        eventId: EVENT_ID_TOILETING,
        aesKey: AES_KEY,
        preview: IMG_URL,
        timestamp: RECORD_TIME,
        subContent: [
          {
            shitPictures: [
              {},
              {},
              {
                shitPicture: 'http://example.com/waste.jpg',
                shitAesKey: 'waste-aes-key',
              },
            ],
          },
        ],
      },
    ];

    const mediaFiles = indexLitterMedia({
      deviceId: DEVICE_ID,
      records,
    });

    assert.equal(mediaFiles.length, 2);
    assert.equal(mediaFiles[0]?.eventId, EVENT_ID_TOILETING);
    assert.equal(mediaFiles[0]?.eventType, PetKitRecordType.TOILETING);
    assert.equal(mediaFiles[1]?.eventType, PetKitRecordType.WASTE_CHECK);
    assert.equal(mediaFiles[1]?.aesKey, 'waste-aes-key');
  });
});

describe('downloadAndDecryptPetKitMedia', () => {
  it('returns null when download fails', async () => {
    const fetchImpl = mock.fn(async () => new Response(null, { status: 404 }));
    const result = await downloadAndDecryptPetKitMedia(
      'http://example.com/missing.jpg',
      AES_KEY,
      fetchImpl,
    );
    assert.equal(result, null);
  });

  it('returns null when the file cannot be decrypted', async () => {
    const fetchImpl = mock.fn(
      async () =>
        new Response(PADDED_CIPHERTEXT.subarray(0, 20), { status: 200 }),
    );
    const result = await downloadAndDecryptPetKitMedia(
      'http://example.com/truncated.jpg',
      AES_KEY,
      fetchImpl,
    );
    assert.equal(result, null);
  });

  it('aborts a hung media fetch once the timeout elapses', async () => {
    const fetchImpl: typeof fetch = (_url, init) =>
      new Promise<Response>((resolve, reject) => {
        // Simulate a slow origin: only an abort signal can end the request
        // before the 200ms response lands.
        const timer = setTimeout(
          () => resolve(new Response(PADDED_CIPHERTEXT, { status: 200 })),
          200,
        );
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(init.signal?.reason ?? new Error('aborted'));
        });
      });

    await assert.rejects(
      downloadAndDecryptPetKitMedia(
        'http://example.com/slow.jpg',
        AES_KEY,
        fetchImpl,
        25,
      ),
      { name: 'TimeoutError' },
    );
  });
});
