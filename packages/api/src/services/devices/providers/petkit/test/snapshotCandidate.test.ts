import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { PetKitRecordType } from '../../../../../lib/petkit/index.ts';
import {
  indexFeederSnapshotMedia,
  indexLitterSnapshotMedia,
  parsePetKitUserId,
  pickLatestSnapshotCandidate,
} from '../snapshotCandidate.ts';

const AES_KEY = 'test-aes-key';
const IMG_OLD = 'https://example.com/old.jpg';
const IMG_NEW = 'https://example.com/new.jpg';

describe('snapshotCandidate', () => {
  it('parsePetKitUserId extracts numeric ids from session strings', () => {
    assert.equal(parsePetKitUserId('user-42'), 42);
    assert.equal(parsePetKitUserId('900001'), 900001);
    assert.equal(parsePetKitUserId(null), 0);
  });

  it('pickLatestSnapshotCandidate prefers the newest timestamp', () => {
    const candidate = pickLatestSnapshotCandidate([
      {
        eventId: 'old',
        eventType: PetKitRecordType.EAT,
        deviceId: 1,
        userId: 42,
        image: IMG_OLD,
        video: null,
        filepath: '1/20260720/eat',
        aesKey: AES_KEY,
        timestamp: 100,
      },
      {
        eventId: 'new',
        eventType: PetKitRecordType.EAT,
        deviceId: 1,
        userId: 42,
        image: IMG_NEW,
        video: null,
        filepath: '1/20260720/eat',
        aesKey: AES_KEY,
        timestamp: 200,
      },
    ]);

    assert.deepEqual(candidate, {
      imageUrl: IMG_NEW,
      aesKey: AES_KEY,
    });
  });

  it('indexLitterSnapshotMedia indexes visit records and graph entries', () => {
    const candidate = indexLitterSnapshotMedia({
      deviceId: 501,
      userId: 42,
      deviceType: 't5',
      visitRecords: [
        {
          eventId: 'visit-1',
          deviceId: 501,
          petId: '88',
          petName: 'Mochi',
          duration: 90,
          timestamp: 100,
          content: null,
          aesKey: AES_KEY,
          preview: IMG_OLD,
        },
      ],
      graphEntries: [
        {
          eventId: 'graph-1',
          petId: '88',
          petName: 'Mochi',
          duration: 90,
          time: 200,
          content: null,
          aesKey: AES_KEY,
          preview: IMG_NEW,
        },
      ],
      subscriptionActive: false,
    });

    assert.deepEqual(candidate, {
      imageUrl: IMG_NEW,
      aesKey: AES_KEY,
    });
  });

  it('indexFeederSnapshotMedia indexes eat records with preview metadata', () => {
    const candidate = indexFeederSnapshotMedia({
      deviceId: 900009999,
      userId: 42,
      deviceType: 'd4h',
      records: {
        eat: [
          {
            items: [
              {
                eventId: 'eat-1',
                aesKey: AES_KEY,
                preview: IMG_NEW,
                eatStartTime: 300,
              },
            ],
          },
        ],
      },
      subscriptionActive: false,
    });

    assert.deepEqual(candidate, {
      imageUrl: IMG_NEW,
      aesKey: AES_KEY,
    });
  });
});
