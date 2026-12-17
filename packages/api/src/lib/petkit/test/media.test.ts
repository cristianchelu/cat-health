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

const TS_WORK_INDATE = 1_672_531_200;
const DEVICE_ID = 855_554_752;
const EVENT_ID_EAT = '1000768495_1738225278';
const EVENT_ID_TOILETING = '855554752_1672531200';
const IMG_URL = 'http://example.com/image.jpg';
const AES_KEY = 'ff0b540e65f347db';
const DECRYPTED_DATA = Buffer.from(
  'WElDrhuRtStQuIHKCurwFIKjdQriKnZSZbhPlKdbXSCDjIYNHFMWTmtyzReOORRa',
  'utf8',
);
const ENCRYPTED_DATA = Buffer.from(
  'f9ab2b83737487cf33d599e4babdad3425524ef51c8bd6108cf2bd7a3cccf77bd12fd1ae751c189a8df2ab20888ed49bb7ac901ab9b2d054725ac58002c6b3849004fe9da68b7c59ecba05d598de8dfd',
  'hex',
);

describe('PetKit media decrypt', () => {
  it('decrypts known ciphertext with AES key', () => {
    const decrypted = decryptPetKitData(ENCRYPTED_DATA, AES_KEY);
    assert.equal(decrypted.toString('utf8'), DECRYPTED_DATA.toString('utf8'));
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
              timestamp: TS_WORK_INDATE,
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
      [[PetKitRecordType.EAT, IMG_URL, AES_KEY, TS_WORK_INDATE]],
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
                completedAt: TS_WORK_INDATE + 100,
              },
            ],
          },
        ],
      },
    });

    assert.deepEqual(
      mediaFiles.map((file) => file.timestamp),
      [TS_WORK_INDATE + 100],
    );
  });

  it('skips feeder records without event id or aes key', () => {
    const records: PetKitFeederMediaRecords = {
      eat: [
        {
          items: [{ preview: IMG_URL, timestamp: TS_WORK_INDATE }],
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
        timestamp: TS_WORK_INDATE,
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
      async () => new Response(ENCRYPTED_DATA.subarray(0, 20), { status: 200 }),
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
          () => resolve(new Response(ENCRYPTED_DATA, { status: 200 })),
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
