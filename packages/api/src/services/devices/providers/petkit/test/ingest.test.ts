import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

import {
  readFeederRecords,
  type FeederDispenseRecord,
} from '../../../../../lib/petkit/types/feeder.ts';
import {
  readLitterVisitRecords,
  readPetOutGraph,
  type PetOutGraphEntry,
} from '../../../../../lib/petkit/types/litter.ts';
import { resolveLocalPetIdFromLinks } from '../../../petLinkResolution.ts';
import {
  dispenseCause,
  mapDispenseRecordToEvent,
  mapFeedRecordToEvent,
} from '../ingest/mapFeedRecord.ts';
import {
  mapLitterVisitRecordToEvent,
  mapPetOutGraphEntryToEvent,
} from '../ingest/mapLitterRecord.ts';
import { resolvePetId } from '../ingest/resolvePetId.ts';
import {
  findOpenLitterGraphEntry,
  isCompletedLitterRecord,
} from '../ingest/sessionIdentity.ts';
import type { ActivitySession } from '../ActivityBridge.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixtureDir = join(__dirname, '../../../../../lib/petkit/test/fixtures');

function loadFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(fixtureDir, name), 'utf8'));
}

const everyItemPasses = () =>
  assert.fail('every fixture item should pass its check');

function fixtureGraphEntry(): PetOutGraphEntry {
  const [entry] = readPetOutGraph(
    loadFixture('pet-out-graph.json'),
    'fixture',
    everyItemPasses,
  );
  assert.ok(entry);
  return entry;
}

/** The feeder records a reply carries, read as a D4H in UTC unless said otherwise. */
function feederRecords(reply: unknown, deviceType = 'd4h') {
  return readFeederRecords(reply, 'fixture', everyItemPasses, {
    deviceType,
    timeZone: 'UTC',
  });
}

const accountConfig = {
  username: 'user',
  password: 'pass',
  pet_links: [{ external_pet_id: '88', pet_id: 2 }],
};

describe('resolveLocalPetIdFromLinks', () => {
  it('maps string cloud pet ids to local pets', () => {
    assert.equal(resolveLocalPetIdFromLinks(accountConfig.pet_links, '88'), 2);
  });

  it('maps numeric cloud pet ids to local pets', () => {
    assert.equal(resolveLocalPetIdFromLinks(accountConfig.pet_links, 88), 2);
  });
});

describe('resolvePetId', () => {
  it('prefers the session pet over cloud links, as it was found', () => {
    const result = resolvePetId({
      config: accountConfig,
      identity: {
        cloudPetId: '88',
        cloudPetName: 'Mochi',
        petWeightGrams: 4300,
      },
      sessionPet: { petId: 5, identification: 'weight' },
    });
    assert.deepEqual(result, { petId: 5, identification: 'weight' });
  });

  it('maps cloud pet id through pet_links', () => {
    const result = resolvePetId({
      config: accountConfig,
      identity: {
        cloudPetId: '88',
        cloudPetName: 'Mochi',
        petWeightGrams: 4300,
      },
    });
    assert.equal(result.petId, 2);
    assert.equal(result.identification, 'cloud');
  });

  it('uses weight when links are missing and exactly one pet matches', () => {
    const result = resolvePetId({
      config: { username: 'user', password: 'pass' },
      identity: { cloudPetId: null, cloudPetName: null, petWeightGrams: 4300 },
      localPetWeights: new Map([
        [1, 3000],
        [2, 4280],
      ]),
    });
    assert.equal(result.petId, 2);
    assert.equal(result.identification, 'weight');
  });
});

describe('mapLitterRecord', () => {
  it('maps pet out graph fixture to litterbox_use', () => {
    const event = mapPetOutGraphEntryToEvent({
      record: fixtureGraphEntry(),
      localDeviceId: 10,
      accountConfig,
    });

    assert.ok(event);
    assert.equal(event.pet_id, 2);
    assert.equal(event.data.type, 'litterbox_use');
  });

  it("keeps the cat's weight apart from what the visit left", () => {
    const event = mapPetOutGraphEntryToEvent({
      record: fixtureGraphEntry(),
      localDeviceId: 10,
      accountConfig,
    });

    assert.deepEqual(
      [event?.data.elimination_weight, event?.cat_weight_grams],
      [undefined, 4280],
    );
  });

  it('maps visit record fixture to litterbox_use', () => {
    const [record] = readLitterVisitRecords(
      loadFixture('litter-visit-records.json'),
      'fixture',
      everyItemPasses,
    );
    assert.ok(record);
    const event = mapLitterVisitRecordToEvent({
      record,
      localDeviceId: 10,
      accountConfig,
    });

    assert.ok(event);
    assert.equal(event.pet_id, 2);
  });
});

describe('mapLitterRecord attribution', () => {
  const unnamedEntry: PetOutGraphEntry = {
    eventId: 'hv-1',
    petId: null,
    petName: null,
    duration: 60,
    time: 1721459905,
    content: { timeIn: 1721459905, timeOut: 1721459965, petWeight: 4280 },
  };

  it("credits a pet the cloud named to PetKit's recognizer", () => {
    const event = mapPetOutGraphEntryToEvent({
      record: { ...unnamedEntry, petId: '88' },
      localDeviceId: 10,
      accountConfig,
    });

    assert.equal(event?.attributed_by, 'recognizer');
  });

  it('credits a pet matched by weight to its weight', () => {
    const event = mapPetOutGraphEntryToEvent({
      record: unnamedEntry,
      localDeviceId: 10,
      accountConfig: { username: 'user', password: 'pass' },
      localPetWeights: new Map([[2, 4280]]),
    });

    assert.deepEqual([event?.pet_id, event?.attributed_by], [2, 'weight']);
  });
});

describe('mapFeedRecord', () => {
  it('maps a scale-less eat record to duration-only food_intake', () => {
    const [record] = feederRecords(
      loadFixture('feeder-eat-records.json'),
    ).eatRecords;
    assert.ok(record);
    const event = mapFeedRecordToEvent({
      record,
      localDeviceId: 11,
      accountConfig,
    });

    assert.ok(event);
    assert.equal(event.pet_id, 2);
    assert.equal(event.data.type, 'food_intake');
    // No scale → no grams, duration carries the consumption signal.
    assert.equal(event.data.amount, undefined);
    assert.equal(event.data.duration, 120);
  });

  it('maps a dispense record to an unattributed food_served of the actual grams', () => {
    const [record] = feederRecords(
      loadFixture('feeder-eat-records.json'),
    ).dispenseRecords;
    assert.ok(record);
    const event = mapDispenseRecordToEvent({
      record,
      localDeviceId: 11,
    });

    assert.ok(event);
    assert.equal(event.pet_id, undefined);
    assert.equal(event.data.type, 'food_served');
    assert.equal(event.caused_by, 'device');
    // Actual dispensed grams (9) preferred over planned (10).
    assert.equal(event.data.amount, 9);
  });
});

describe('mapDispenseRecordToEvent', () => {
  function dispense(
    overrides: Partial<FeederDispenseRecord>,
  ): FeederDispenseRecord {
    return {
      eventId: null,
      deviceId: 99,
      plannedAmount: 10,
      dispensedAmount: 9,
      dispensedAt: 1765353600,
      outcome: 'dispensed',
      src: 1,
      ...overrides,
    };
  }

  it('maps nothing for a skipped meal', () => {
    const event = mapDispenseRecordToEvent({
      record: dispense({ outcome: 'skipped', dispensedAmount: 0 }),
      localDeviceId: 11,
    });
    assert.equal(event, null);
  });

  it('maps nothing for a failed meal', () => {
    const event = mapDispenseRecordToEvent({
      record: dispense({ outcome: 'failed' }),
      localDeviceId: 11,
    });
    assert.equal(event, null);
  });

  it('maps nothing for a pending meal', () => {
    const event = mapDispenseRecordToEvent({
      record: dispense({ outcome: 'pending', dispensedAmount: null }),
      localDeviceId: 11,
    });
    assert.equal(event, null);
  });

  it('maps nothing for a dispense that moved no food', () => {
    const event = mapDispenseRecordToEvent({
      record: dispense({ dispensedAmount: 0 }),
      localDeviceId: 11,
    });
    assert.equal(event, null);
  });

  it('maps nothing for a meal PetKit moved to tomorrow (status 2)', () => {
    const [record] = feederRecords({
      feed: [
        {
          day: 20261210,
          items: [
            {
              eventId: 'moved',
              src: 1,
              time: 28800,
              amount: 10,
              status: 2,
              state: { result: 0, realAmount: 10, completedAt: 1765353630 },
            },
          ],
        },
      ],
    }).dispenseRecords;
    assert.ok(record);

    assert.equal(mapDispenseRecordToEvent({ record, localDeviceId: 11 }), null);
  });

  it('serves the summed hoppers of a dual-hopper feed', () => {
    const [record] = feederRecords(
      {
        feed: [
          {
            day: 20261210,
            items: [
              {
                eventId: 'dual-1',
                src: 1,
                time: 28800,
                amount1: 6,
                amount2: 4,
                state: {
                  result: 0,
                  realAmount1: 5,
                  realAmount2: 4,
                  completedAt: 1765353630,
                },
              },
            ],
          },
        ],
      },
      'd4sh',
    ).dispenseRecords;
    assert.ok(record);
    const event = mapDispenseRecordToEvent({ record, localDeviceId: 11 });
    assert.equal(event?.data.amount, 9);
  });

  it('imports a D1 button feed at its own time', () => {
    const [record] = feederRecords(
      {
        feed: [
          {
            day: 20261210,
            items: [
              {
                deviceId: 99,
                src: 4,
                time: 28800,
                amount: 20,
                state: { errCode: '' },
              },
            ],
          },
        ],
      },
      'feeder',
    ).dispenseRecords;
    assert.ok(record);
    const event = mapDispenseRecordToEvent({ record, localDeviceId: 11 });
    assert.ok(event);
    assert.equal(event.caused_by, 'human');
    assert.equal(event.data.amount, 20);
    assert.equal(event.timestamp?.getTime(), Date.UTC(2026, 11, 10, 8));
  });
});

describe('dispenseCause', () => {
  it('reads a feeding-plan dispense (src 1) as the device', () => {
    assert.equal(dispenseCause(1), 'device');
  });

  it('reads a remote dispense (src 2) as a person', () => {
    assert.equal(dispenseCause(2), 'human');
  });

  it('reads an app feed (src 3) as a person', () => {
    assert.equal(dispenseCause(3), 'human');
  });

  it("reads a press of the feeder's button (src 4) as a person", () => {
    assert.equal(dispenseCause(4), 'human');
  });

  it('leaves an unrecognised code unknown', () => {
    assert.equal(dispenseCause(0), 'unknown');
    assert.equal(dispenseCause(99), 'unknown');
  });

  it('leaves a missing code unknown', () => {
    assert.equal(dispenseCause(null), 'unknown');
  });
});

describe('sessionIdentity', () => {
  it('finds open graph entry for active litter session', () => {
    const graph = readPetOutGraph(
      loadFixture('pet-out-graph.json'),
      'fixture',
      everyItemPasses,
    );
    const session: ActivitySession = {
      deviceId: 10,
      kind: 'litter',
      startedAt: new Date(1721459905 * 1000),
      signalValue: 1721459905,
    };

    const openEntry = findOpenLitterGraphEntry(graph, session);
    assert.ok(openEntry);
    assert.equal(openEntry.petId, '88');
    assert.equal(isCompletedLitterRecord(openEntry), true);
  });
});
