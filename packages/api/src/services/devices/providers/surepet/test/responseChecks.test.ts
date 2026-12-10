import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

import { SurePetClient } from '../SurePetClient.ts';
import {
  SurePetResponseShapeError,
  type SurePetSkippedItem,
} from '../responseChecks.ts';

const TOKEN = 'x'.repeat(360);
const HOUSEHOLD = 60001;
const FEEDER = 50002;

const PET = {
  id: 501,
  name: 'Jazz',
  household_id: HOUSEHOLD,
  tag_id: 77,
  tag: { id: 77 },
};

const DEVICE = {
  id: FEEDER,
  product_id: 4,
  household_id: HOUSEHOLD,
  name: 'Feeder',
  serial_number: 'H0-123',
  parent_device_id: 1,
  status: {
    battery: 5.8,
    signal: { device_rssi: -60 },
    bowl_status: [{ position: 0, current_weight: 40 }],
    online: true,
  },
  control: {
    lid: { close_delay: 4 },
    training_mode: 0,
    bowls: { type: 4, settings: [{ food_type: 1, target: 25 }, null] },
  },
  tags: [{ id: 77, profile: 2 }, null],
};

const DATAPOINT_WEIGHT = { index: 0, weight: 37, change: -3, food_type_id: 1 };

const DATAPOINT = {
  from: '2026-12-01T08:00:00+00:00',
  to: '2026-12-01T08:01:00+00:00',
  duration: 60,
  context: 1,
  weights: [DATAPOINT_WEIGHT],
  tag_id: 77,
  device_id: FEEDER,
};

const FRAME = { index: 0, change: -3, current_weight: 37 };

const WEIGHT_RECORD = {
  id: 1,
  device_id: FEEDER,
  tag_id: 77,
  duration: 60,
  context: 1,
  frames: [FRAME],
};

const ENTRY = {
  id: 9001,
  type: 22,
  created_at: '2026-12-01T08:01:00+00:00',
  data: '{"weight":{"food_type":[1,1],"target":[25,25]}}',
  weights: [WEIGHT_RECORD],
  pets: [{ id: 501, tag_id: 77 }],
  feeding: { datapoints: [DATAPOINT] },
};

function answer(body: unknown) {
  mock.method(
    globalThis,
    'fetch',
    async () => new Response(JSON.stringify(body), { status: 200 }),
  );
}

function client(skipped: SurePetSkippedItem[] = []) {
  return new SurePetClient({
    email: 'cat@example.com',
    password: 'secret',
    deviceId: 'device-1',
    token: TOKEN,
    onItemSkipped: (item) => skipped.push(item),
  });
}

/** `value` with `key` renamed, as a vendor rename arrives. */
function renamed<T extends object>(value: T, key: keyof T & string): unknown {
  const { [key]: moved, ...rest } = value;
  return { ...rest, [`${key}_v2`]: moved };
}

describe('SurePet response checks', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  describe('me/start', () => {
    const START = { households: [{ id: HOUSEHOLD }], devices: [], pets: [] };

    it('accepts the household list', async () => {
      answer({ data: START });
      assert.deepEqual(await client().meStart(), START);
    });

    it('accepts a field it does not know', async () => {
      answer({ data: { ...START, user: { id: 1 } }, meta: 1 });
      const start = await client().meStart();
      assert.equal(start.households?.[0]?.id, HOUSEHOLD);
    });

    it('rejects the whole reply when a household loses its id', async () => {
      answer({ data: { households: [{ household_id: HOUSEHOLD }] } });
      await assert.rejects(
        client().meStart(),
        (error) =>
          error instanceof SurePetResponseShapeError &&
          error.path === '/data/households/0',
      );
    });
  });

  describe('pet list', () => {
    it('accepts a pet', async () => {
      answer({ data: [PET] });
      assert.deepEqual(await client().getPets(HOUSEHOLD), [PET]);
    });

    it('accepts a field it does not know', async () => {
      answer({ data: [{ ...PET, species_id: 1 }] });
      assert.equal((await client().getPets(HOUSEHOLD)).length, 1);
    });

    it('skips a pet whose id was renamed and keeps the rest', async () => {
      const skipped: SurePetSkippedItem[] = [];
      answer({ data: [renamed(PET, 'id'), { ...PET, id: 502 }] });

      const pets = await client(skipped).getPets(HOUSEHOLD);

      assert.deepEqual(
        pets.map((pet) => pet.id),
        [502],
      );
      assert.deepEqual(
        skipped.map((item) => item.path),
        ['/data/0'],
      );
    });

    it('rejects the whole reply when data is no longer a list', async () => {
      answer({ data: { pets: [PET] } });
      await assert.rejects(
        client().getPets(HOUSEHOLD),
        SurePetResponseShapeError,
      );
    });
  });

  describe('device list', () => {
    it('accepts a device', async () => {
      answer({ data: [DEVICE] });
      assert.deepEqual(await client().getDevices(HOUSEHOLD), [DEVICE]);
    });

    it('accepts a field it does not know', async () => {
      answer({ data: [{ ...DEVICE, version: 'abc' }] });
      assert.equal((await client().getDevices(HOUSEHOLD)).length, 1);
    });

    it('skips a device whose bowl reading changed type', async () => {
      const skipped: SurePetSkippedItem[] = [];
      const reshaped = {
        ...DEVICE,
        status: { bowl_status: [{ position: 0, current_weight: '40g' }] },
      };
      answer({ data: [reshaped] });

      assert.deepEqual(await client(skipped).getDevices(HOUSEHOLD), []);
      assert.deepEqual(
        skipped.map((item) => item.path),
        ['/data/0/status/bowl_status/0/current_weight'],
      );
    });
  });

  describe('device detail', () => {
    it('accepts a device', async () => {
      answer({ data: DEVICE });
      assert.deepEqual(await client().getDevice(FEEDER), DEVICE);
    });

    it('accepts a field it does not know', async () => {
      answer({ data: { ...DEVICE, status: { ...DEVICE.status, led: 1 } } });
      assert.equal((await client().getDevice(FEEDER)).id, FEEDER);
    });

    it('rejects the reply when product_id was renamed', async () => {
      answer({ data: renamed(DEVICE, 'product_id') });
      await assert.rejects(
        client().getDevice(FEEDER),
        (error) =>
          error instanceof SurePetResponseShapeError && error.path === '/data',
      );
    });
  });

  describe('device tags', () => {
    it('accepts tags and drops the empty slots', async () => {
      answer({ data: [{ id: 77, profile: 2 }, null] });
      assert.deepEqual(await client().getDeviceTags(FEEDER), [
        { id: 77, profile: 2 },
      ]);
    });

    it('accepts a field it does not know', async () => {
      answer({ data: [{ id: 77, created_at: 'today' }] });
      assert.equal((await client().getDeviceTags(FEEDER)).length, 1);
    });

    it('skips a tag whose id was renamed', async () => {
      const skipped: SurePetSkippedItem[] = [];
      answer({ data: [{ tag_id: 77 }, { id: 78 }] });

      const tags = await client(skipped).getDeviceTags(FEEDER);

      assert.deepEqual(tags, [{ id: 78 }]);
      assert.deepEqual(
        skipped.map((item) => item.path),
        ['/data/0'],
      );
    });
  });

  describe('control status', () => {
    it('accepts a pending request', async () => {
      answer({ data: [{ request_id: 'abc', status_id: 1 }] });
      assert.deepEqual(await client().getControlStatus(FEEDER), [
        { request_id: 'abc', status_id: 1 },
      ]);
    });

    it('accepts a field it does not know', async () => {
      answer({ data: [{ request_id: 'abc', status: 2, retries: 0 }] });
      assert.equal((await client().getControlStatus(FEEDER)).length, 1);
    });

    it('skips a request whose status changed type', async () => {
      const skipped: SurePetSkippedItem[] = [];
      answer({ data: [{ request_id: 'abc', status_id: 'done' }] });

      assert.deepEqual(await client(skipped).getControlStatus(FEEDER), []);
      assert.deepEqual(
        skipped.map((item) => item.path),
        ['/data/0/status_id'],
      );
    });
  });

  describe('timeline', () => {
    it('accepts an entry with its report', async () => {
      answer({ data: [ENTRY] });
      const page = await client().getTimeline(HOUSEHOLD);
      assert.deepEqual(page.entries, [ENTRY]);
    });

    it('accepts a field it does not know', async () => {
      answer({
        data: [
          {
            ...ENTRY,
            devices: [{ id: FEEDER }],
            feeding: { datapoints: [{ ...DATAPOINT, actual_weight: 33 }] },
          },
        ],
      });
      const page = await client().getTimeline(HOUSEHOLD);
      assert.equal(page.entries[0]?.feeding?.datapoints?.length, 1);
    });

    it('skips an entry whose weight frames are no longer a list', async () => {
      const skipped: SurePetSkippedItem[] = [];
      const reshaped = {
        ...ENTRY,
        id: 9002,
        weights: [{ ...WEIGHT_RECORD, frames: { index: 0 } }],
      };
      answer({ data: [reshaped, ENTRY] });

      const page = await client(skipped).getTimeline(HOUSEHOLD);

      assert.deepEqual(
        page.entries.map((entry) => entry.id),
        [9001],
      );
      assert.deepEqual(
        skipped.map((item) => item.path),
        ['/data/0/weights/0/frames'],
      );
    });

    it('moves its cursor past a skipped entry', async () => {
      answer({ data: [{ ...ENTRY, id: 9002, type: 'feed' }, ENTRY] });
      const page = await client().getTimeline(HOUSEHOLD);
      assert.equal(page.maxId, 9002);
      assert.equal(page.size, 2);
    });

    it('skips only the report datapoint whose bowl change changed type', async () => {
      const skipped: SurePetSkippedItem[] = [];
      const broken = { ...DATAPOINT, weights: [{ index: 0, change: '-3' }] };
      answer({
        data: [{ ...ENTRY, feeding: { datapoints: [broken, DATAPOINT] } }],
      });

      const page = await client(skipped).getTimeline(HOUSEHOLD);

      assert.equal(page.entries[0]?.id, 9001);
      assert.deepEqual(page.entries[0]?.feeding?.datapoints, [DATAPOINT]);
      assert.deepEqual(
        skipped.map((item) => item.path),
        ['/data/0/feeding/datapoints/0/weights/0/change'],
      );
    });

    const withFrame = (frame: unknown) => ({
      ...ENTRY,
      weights: [{ ...WEIGHT_RECORD, frames: [frame] }],
    });
    const entryLosing = [
      { field: 'type', entry: renamed(ENTRY, 'type'), at: '' },
      { field: 'created_at', entry: renamed(ENTRY, 'created_at'), at: '' },
      {
        field: 'a weight record device_id',
        entry: { ...ENTRY, weights: [renamed(WEIGHT_RECORD, 'device_id')] },
        at: '/weights/0',
      },
      {
        field: 'a frame index',
        entry: withFrame(renamed(FRAME, 'index')),
        at: '/weights/0/frames/0',
      },
      {
        field: 'a frame change',
        entry: withFrame(renamed(FRAME, 'change')),
        at: '/weights/0/frames/0',
      },
    ];
    for (const { field, entry, at } of entryLosing) {
      it(`skips an entry that lost ${field}`, async () => {
        const skipped: SurePetSkippedItem[] = [];
        answer({ data: [entry, { ...ENTRY, id: 9002 }] });

        const page = await client(skipped).getTimeline(HOUSEHOLD);

        assert.deepEqual(
          page.entries.map((kept) => kept.id),
          [9002],
        );
        assert.deepEqual(
          skipped.map((item) => item.path),
          [`/data/0${at}`],
        );
      });
    }

    const datapointLosing = [
      { field: 'from', datapoint: renamed(DATAPOINT, 'from'), at: '' },
      {
        field: 'device_id',
        datapoint: renamed(DATAPOINT, 'device_id'),
        at: '',
      },
      { field: 'weights', datapoint: renamed(DATAPOINT, 'weights'), at: '' },
      {
        field: 'a bowl change',
        datapoint: {
          ...DATAPOINT,
          weights: [renamed(DATAPOINT_WEIGHT, 'change')],
        },
        at: '/weights/0',
      },
    ];
    for (const { field, datapoint, at } of datapointLosing) {
      it(`skips a report datapoint that lost ${field}`, async () => {
        const skipped: SurePetSkippedItem[] = [];
        answer({
          data: [{ ...ENTRY, feeding: { datapoints: [datapoint, DATAPOINT] } }],
        });

        const page = await client(skipped).getTimeline(HOUSEHOLD);

        assert.deepEqual(page.entries[0]?.feeding?.datapoints, [DATAPOINT]);
        assert.deepEqual(
          skipped.map((item) => item.path),
          [`/data/0/feeding/datapoints/0${at}`],
        );
      });
    }

    it('rejects the whole reply when data is no longer a list', async () => {
      answer({ data: { entries: [ENTRY] } });
      await assert.rejects(
        client().getTimeline(HOUSEHOLD),
        SurePetResponseShapeError,
      );
    });
  });
});
