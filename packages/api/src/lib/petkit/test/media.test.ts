import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it, mock } from 'node:test';

import { decryptPetKitData } from '../media/decrypt.ts';
import {
  DownloadDecryptMedia,
  downloadAndDecryptPetKitMedia,
} from '../media/downloadDecryptMedia.ts';
import {
  constructPetKitVideoUrl,
  getDateFromTimestamp,
  getRecordTimestamp,
  isPetKitSubscriptionActive,
} from '../media/helpers.ts';
import { PetKitCloudMediaManager } from '../media/MediaManager.ts';
import {
  PetKitMediaType,
  PetKitRecordType,
  type PetKitFeederMediaRecords,
  type PetKitLitterMediaRecord,
} from '../media/types.ts';

const TS_WORK_INDATE = 1_672_531_200;
const DEVICE_ID = 855_554_752;
const USER_ID = 794_568_421;
const EVENT_ID_EAT = '1000768495_1738225278';
const EVENT_ID_TOILETING = '855554752_1672531200';
const DATE_YYYYMMDD = '20230101';
const IMG_URL = 'http://example.com/image.jpg';
const VIDEO_URL = 'http://example.com/video.mp4';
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

describe('PetKit media helpers', () => {
  it('formats record timestamps into yyyymmdd', () => {
    assert.equal(getDateFromTimestamp(TS_WORK_INDATE), DATE_YYYYMMDD);
    assert.equal(getDateFromTimestamp(null), 'unknown');
  });

  it('detects active cloud subscription from work indate', () => {
    const future = Math.floor(Date.now() / 1000) + 86_400;
    const past = Math.floor(Date.now() / 1000) - 86_400;
    assert.equal(isPetKitSubscriptionActive(future), true);
    assert.equal(isPetKitSubscriptionActive(past), false);
    assert.equal(isPetKitSubscriptionActive(null), false);
  });

  it('extracts the first available record timestamp field', () => {
    assert.equal(
      getRecordTimestamp({ timestamp: TS_WORK_INDATE }),
      TS_WORK_INDATE,
    );
    assert.equal(
      getRecordTimestamp({ completedAt: TS_WORK_INDATE + 100 }),
      TS_WORK_INDATE + 100,
    );
    assert.equal(getRecordTimestamp({}), null);
  });

  it('constructs feeder video URLs when subscription is active', () => {
    const mediaApi = `http://example.com/media?startTime=1234567890&deviceId=${DEVICE_ID}&mark=1234567890`;
    const url = constructPetKitVideoUrl(
      'feeder',
      {
        mediaApi,
        eatEndTime: 123_456_789,
      },
      USER_ID,
      true,
    );
    assert.equal(
      url,
      `/feeder/cloud/video?startTime=1234567890&deviceId=${DEVICE_ID}&userId=${USER_ID}&mark=1234567890&endTime=123456789`,
    );
    assert.equal(
      constructPetKitVideoUrl('feeder', { mediaApi }, USER_ID, false),
      null,
    );
    assert.equal(
      constructPetKitVideoUrl('feeder', { mediaApi }, 0, true),
      null,
    );
  });
});

describe('PetKitCloudMediaManager', () => {
  it('indexes feeder eat records with preview and video metadata', () => {
    const manager = new PetKitCloudMediaManager();
    const records: PetKitFeederMediaRecords = {
      eat: [
        {
          items: [
            {
              eventId: EVENT_ID_EAT,
              aesKey: AES_KEY,
              preview: IMG_URL,
              timestamp: TS_WORK_INDATE,
              mediaApi: `http://example.com/media?startTime=1234567890&deviceId=${DEVICE_ID}&mark=1234567890`,
            },
          ],
        },
      ],
    };

    const mediaFiles = manager.indexFeederRecords({
      deviceId: DEVICE_ID,
      userId: USER_ID,
      deviceType: 'd4h',
      records,
      subscriptionActive: true,
    });

    assert.equal(mediaFiles.length, 1);
    assert.equal(mediaFiles[0]?.eventId, EVENT_ID_EAT);
    assert.equal(mediaFiles[0]?.eventType, PetKitRecordType.EAT);
    assert.equal(mediaFiles[0]?.image, IMG_URL);
    assert.match(mediaFiles[0]?.video ?? '', /cloud\/video/);
    assert.equal(
      mediaFiles[0]?.filepath,
      `${DEVICE_ID}/${DATE_YYYYMMDD}/${PetKitRecordType.EAT}`,
    );
  });

  it('skips feeder records without event id or aes key', () => {
    const manager = new PetKitCloudMediaManager();
    const records: PetKitFeederMediaRecords = {
      eat: [
        {
          items: [{ preview: IMG_URL, timestamp: TS_WORK_INDATE }],
        },
      ],
    };

    assert.deepEqual(
      manager.indexFeederRecords({
        deviceId: DEVICE_ID,
        userId: USER_ID,
        deviceType: 'd4h',
        records,
        subscriptionActive: true,
      }),
      [],
    );
  });

  it('indexes litter toileting records and waste-check images', () => {
    const manager = new PetKitCloudMediaManager();
    const records: PetKitLitterMediaRecord[] = [
      {
        eventId: EVENT_ID_TOILETING,
        aesKey: AES_KEY,
        preview: IMG_URL,
        timestamp: TS_WORK_INDATE,
        mediaApi: `http://example.com/media?startTime=1234567890&deviceId=${DEVICE_ID}&mark=1234567890`,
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

    const mediaFiles = manager.indexLitterRecords({
      deviceId: DEVICE_ID,
      userId: USER_ID,
      deviceType: 't5',
      records,
      subscriptionActive: true,
    });

    assert.equal(mediaFiles.length, 2);
    assert.equal(mediaFiles[0]?.eventId, EVENT_ID_TOILETING);
    assert.equal(mediaFiles[0]?.eventType, PetKitRecordType.TOILETING);
    assert.equal(mediaFiles[1]?.eventType, PetKitRecordType.WASTE_CHECK);
    assert.equal(mediaFiles[1]?.aesKey, 'waste-aes-key');
  });

  it('lists cloud media missing from the local index', () => {
    const manager = new PetKitCloudMediaManager();
    const cloudMedia = [
      {
        eventId: EVENT_ID_EAT,
        eventType: PetKitRecordType.EAT,
        deviceId: DEVICE_ID,
        userId: USER_ID,
        image: IMG_URL,
        video: VIDEO_URL,
        filepath: `${DEVICE_ID}/${DATE_YYYYMMDD}/${PetKitRecordType.EAT}`,
        aesKey: AES_KEY,
        timestamp: TS_WORK_INDATE,
      },
    ];

    const missing = manager.listMissingCloudMedia(
      cloudMedia,
      [PetKitMediaType.IMAGE],
      [PetKitRecordType.EAT],
    );
    assert.equal(missing.length, 1);

    manager.addLocalMediaFile({
      eventId: EVENT_ID_EAT,
      deviceId: DEVICE_ID,
      timestamp: TS_WORK_INDATE,
      mediaType: PetKitMediaType.IMAGE,
      eventType: PetKitRecordType.EAT,
      fullFilePath: '/tmp/snapshot.jpg',
    });

    assert.equal(
      manager.listMissingCloudMedia(
        cloudMedia,
        [PetKitMediaType.IMAGE],
        [PetKitRecordType.EAT],
      ).length,
      0,
    );
  });
});

describe('DownloadDecryptMedia', () => {
  let tempDir = '';

  after(async () => {
    mock.restoreAll();
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('downloads, decrypts, and saves image files', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'petkit-media-'));
    const fetchImpl = mock.fn(
      async () => new Response(ENCRYPTED_DATA, { status: 200 }),
    );
    const downloader = new DownloadDecryptMedia(tempDir, fetchImpl);

    const fileData = {
      eventId: EVENT_ID_EAT,
      eventType: PetKitRecordType.EAT,
      deviceId: DEVICE_ID,
      userId: USER_ID,
      image: IMG_URL,
      video: null,
      filepath: `${DEVICE_ID}/${DATE_YYYYMMDD}/${PetKitRecordType.EAT}`,
      aesKey: AES_KEY,
      timestamp: TS_WORK_INDATE,
    };

    await downloader.downloadFile(fileData, [PetKitMediaType.IMAGE]);

    const savedPath = downloader.getFilePath(
      `${DEVICE_ID}_${TS_WORK_INDATE}.${PetKitMediaType.IMAGE}`,
    );
    const saved = await readFile(savedPath);
    assert.equal(saved.toString('utf8'), DECRYPTED_DATA.toString('utf8'));
    assert.equal(fetchImpl.mock.callCount(), 1);
  });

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
