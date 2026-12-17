import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  indexFeederSnapshotMedia,
  indexLitterSnapshotMedia,
} from '../snapshotCandidate.ts';

const AES_KEY = 'test-aes-key';
const IMG_OLD = 'https://example.com/old.jpg';
const IMG_NEW = 'https://example.com/new.jpg';

describe('snapshotCandidate', () => {
  it('indexLitterSnapshotMedia indexes visit records and graph entries', () => {
    const candidate = indexLitterSnapshotMedia({
      deviceId: 501,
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
    });

    assert.deepEqual(candidate, {
      imageUrl: IMG_NEW,
      aesKey: AES_KEY,
    });
  });

  it('indexFeederSnapshotMedia indexes eat records with preview metadata', () => {
    const candidate = indexFeederSnapshotMedia({
      deviceId: 70009001,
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
    });

    assert.deepEqual(candidate, {
      imageUrl: IMG_NEW,
      aesKey: AES_KEY,
    });
  });
});
