import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  PET_FACT_GROUPS,
  type GetAccountPublishingResponseDTO,
  type PetFactGroup,
} from 'shared';

import {
  publishingRows,
  publishingSelectionOf,
  readPublishingDraft,
  setDevicePublished,
  setPetGroupPublished,
} from '../publishingSelection.ts';

const LUNA = 1;
const JAZZ = 2;
const LITTERBOX = 10;
const FOUNTAIN = 11;

function groups(unavailable: PetFactGroup[] = []) {
  return PET_FACT_GROUPS.map((group) => ({
    group,
    available: !unavailable.includes(group),
    source_device_ids: [],
  }));
}

/** Jazz drinks from no fountain and eats from no feeder that weighs meals. */
const CATALOG: GetAccountPublishingResponseDTO = {
  pets: [
    { pet_id: LUNA, name: 'Luna', groups: groups() },
    { pet_id: JAZZ, name: 'Jazz', groups: groups(['food', 'water']) },
  ],
  devices: [
    { device_id: LITTERBOX, name: 'Kitchen litterbox', type: 'litterbox' },
    { device_id: FOUNTAIN, name: 'Hallway fountain', type: 'water_fountain' },
  ],
};

const NOTHING_HELD = readPublishingDraft(undefined);

describe('readPublishingDraft', () => {
  it('opens whatever is stored', () => {
    for (const junk of [null, undefined, 42, 'nope', [], {}]) {
      assert.deepEqual(readPublishingDraft(junk), {
        excluded_pet_groups: [],
        excluded_device_ids: [],
      });
    }
    assert.deepEqual(
      readPublishingDraft({
        excluded_pet_groups: 'all',
        excluded_device_ids: [LITTERBOX, 'eleven', null],
      }),
      { excluded_pet_groups: [], excluded_device_ids: [LITTERBOX] },
    );
  });

  it('puts the same exclusions in the same order however they were stored', () => {
    assert.deepEqual(
      readPublishingDraft({
        excluded_pet_groups: [
          { pet_id: JAZZ, groups: ['water', 'presence', 'water'] },
          { pet_id: LUNA, groups: ['litterbox'] },
          { pet_id: JAZZ, groups: ['weight'] },
        ],
        excluded_device_ids: [FOUNTAIN, LITTERBOX, FOUNTAIN],
      }),
      {
        excluded_pet_groups: [
          { pet_id: LUNA, groups: ['litterbox'] },
          { pet_id: JAZZ, groups: ['presence', 'weight', 'water'] },
        ],
        excluded_device_ids: [LITTERBOX, FOUNTAIN],
      },
    );
  });

  it('drops groups it does not know and pets left holding nothing back', () => {
    assert.deepEqual(
      readPublishingDraft({
        excluded_pet_groups: [
          { pet_id: LUNA, groups: ['mood'] },
          { pet_id: JAZZ, groups: ['mood', 'weight'] },
        ],
      }).excluded_pet_groups,
      [{ pet_id: JAZZ, groups: ['weight'] }],
    );
  });
});

describe('publishingRows', () => {
  it('publishes everything while nothing is held back', () => {
    const rows = publishingRows(CATALOG, NOTHING_HELD);

    assert.deepEqual(
      rows.pets[0].groups.map((row) => row.published),
      PET_FACT_GROUPS.map(() => true),
    );
    assert.deepEqual(
      rows.devices.map((row) => row.published),
      [true, true],
    );
  });

  it("lists a pet's groups in the shared order", () => {
    const shuffled: GetAccountPublishingResponseDTO = {
      pets: [{ pet_id: LUNA, name: 'Luna', groups: groups().reverse() }],
      devices: [],
    };

    assert.deepEqual(
      publishingRows(shuffled, NOTHING_HELD).pets[0].groups.map(
        (row) => row.group,
      ),
      [...PET_FACT_GROUPS],
    );
  });

  it('reads an unavailable group as not published', () => {
    const jazz = publishingRows(CATALOG, NOTHING_HELD).pets[1];
    const water = jazz.groups.find((row) => row.group === 'water');

    assert.deepEqual(water, {
      group: 'water',
      available: false,
      published: false,
    });
  });

  it('switches off what the draft holds back, and nothing else', () => {
    const rows = publishingRows(
      CATALOG,
      readPublishingDraft({
        excluded_pet_groups: [{ pet_id: LUNA, groups: ['weight'] }],
        excluded_device_ids: [FOUNTAIN],
      }),
    );

    const off = (petIndex: number) =>
      rows.pets[petIndex].groups
        .filter((row) => !row.published)
        .map((row) => row.group);
    assert.deepEqual(off(0), ['weight']);
    assert.deepEqual(off(1), ['water', 'food']);
    assert.deepEqual(
      rows.devices.map((row) => row.published),
      [true, false],
    );
  });
});

describe('setPetGroupPublished', () => {
  it('holds one group of one pet back', () => {
    const draft = setPetGroupPublished(
      CATALOG,
      NOTHING_HELD,
      JAZZ,
      'weight',
      false,
    );

    assert.deepEqual(draft.excluded_pet_groups, [
      { pet_id: JAZZ, groups: ['weight'] },
    ]);
  });

  it('lands back on the draft it started from once the group is published again', () => {
    const held = setPetGroupPublished(
      CATALOG,
      NOTHING_HELD,
      LUNA,
      'litterbox',
      false,
    );

    assert.deepEqual(
      setPetGroupPublished(CATALOG, held, LUNA, 'litterbox', true),
      NOTHING_HELD,
    );
  });

  it("leaves the pet's other groups and other pets as they were", () => {
    const start = readPublishingDraft({
      excluded_pet_groups: [
        { pet_id: LUNA, groups: ['water'] },
        { pet_id: JAZZ, groups: ['presence'] },
      ],
    });

    assert.deepEqual(
      setPetGroupPublished(CATALOG, start, LUNA, 'presence', false)
        .excluded_pet_groups,
      [
        { pet_id: LUNA, groups: ['presence', 'water'] },
        { pet_id: JAZZ, groups: ['presence'] },
      ],
    );
  });

  it('writes nothing for a group that is not available', () => {
    assert.deepEqual(
      setPetGroupPublished(CATALOG, NOTHING_HELD, JAZZ, 'water', false),
      NOTHING_HELD,
    );
  });

  it('writes nothing for a pet the catalog does not list', () => {
    assert.deepEqual(
      setPetGroupPublished(CATALOG, NOTHING_HELD, 99, 'weight', false),
      NOTHING_HELD,
    );
  });
});

describe('setDevicePublished', () => {
  it('holds a device back', () => {
    assert.deepEqual(
      setDevicePublished(NOTHING_HELD, FOUNTAIN, false).excluded_device_ids,
      [FOUNTAIN],
    );
  });

  it('lands back on the draft it started from once the device is published again', () => {
    const held = setDevicePublished(NOTHING_HELD, FOUNTAIN, false);

    assert.deepEqual(setDevicePublished(held, FOUNTAIN, true), NOTHING_HELD);
  });
});

describe('publishingSelectionOf', () => {
  it('stores nothing while nothing is held back', () => {
    assert.equal(publishingSelectionOf(NOTHING_HELD), undefined);
  });

  it('stores only the lists that hold something back', () => {
    assert.deepEqual(
      publishingSelectionOf(setDevicePublished(NOTHING_HELD, FOUNTAIN, false)),
      { excluded_device_ids: [FOUNTAIN] },
    );
  });
});
