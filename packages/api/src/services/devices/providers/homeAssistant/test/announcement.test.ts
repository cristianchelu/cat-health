import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { DeviceSignal } from 'shared';
import type { PetStatus } from '../../../../pets/petStatus.ts';
import type { DeviceStatusReading } from '../../../deviceStatus.ts';
import {
  buildAnnouncement,
  withRemovals,
  type AnnouncementInput,
  type HaObject,
} from '../announcement.ts';

const space = {
  root: 'cats/hub',
  namespace: 'cats',
  discoveryPrefix: 'homeassistant',
  accountId: 7,
};

const availability = {
  topic: 'cats/hub/availability',
  online: 'online',
  offline: 'offline',
};

const EVERY_SOURCE: PetStatus['sources'] = {
  presence: { deviceIds: [] },
  weight: { deviceIds: [3] },
  litterbox: { deviceIds: [3] },
  water: { deviceIds: [4] },
  food: { deviceIds: [5] },
};

const luna = (overrides: Partial<PetStatus> = {}): PetStatus => ({
  petId: 1,
  name: 'Luna',
  breed: 'European Shorthair',
  dayStart: new Date('2026-12-01T22:00:00.000Z'),
  sources: EVERY_SOURCE,
  presence: {
    state: 'home',
    context: null,
    since: new Date('2026-11-30T08:00:00.000Z'),
  },
  weight: { grams: 4200, measuredAt: new Date('2026-12-01T06:00:00.000Z') },
  targetWeightG: null,
  litterbox: {
    visitsToday: 3,
    urinationsToday: 2,
    defecationsToday: 1,
    lastVisitAt: new Date('2026-12-01T20:00:00.000Z'),
    lastUrinationAt: new Date('2026-12-01T20:00:00.000Z'),
    lastDefecationAt: null,
  },
  water: { mlToday: 120, lastDrinkAt: null, band: { lower: 150, upper: 250 } },
  food: { kcalToday: 180, lastMealAt: null, band: null },
  ...overrides,
});

const signal = (
  key: string,
  value: DeviceSignal['value'],
  severity?: DeviceSignal['severity'],
): DeviceSignal => ({
  key,
  label_key: 'devices.signals.water_level',
  value,
  display: { kind: 'none' },
  icon: 'water',
  category: 'primary',
  ...(severity ? { severity } : {}),
});

const fountain = (
  overrides: Partial<DeviceStatusReading> = {},
): DeviceStatusReading => ({
  id: 4,
  name: 'Hallway fountain',
  type: 'water_fountain',
  status: 'online',
  lastSeenMs: null,
  signals: [signal('water_level', { kind: 'percent', value: 60 })],
  ...overrides,
});

const announce = (overrides: Partial<AnnouncementInput> = {}): HaObject[] =>
  buildAnnouncement({
    space,
    availability,
    pets: [luna()],
    devices: [fountain()],
    selection: undefined,
    frames: new Map(),
    ...overrides,
  });

const find = (objects: HaObject[], objectId: string): HaObject => {
  const object = objects.find((candidate) => candidate.objectId === objectId);
  assert.ok(object, `${objectId} is not announced`);
  return object;
};

const stateOf = (object: HaObject, topic: string): Record<string, unknown> => {
  const payload = object.retained.get(topic);
  assert.equal(typeof payload, 'string');
  const parsed: Record<string, unknown> = JSON.parse(String(payload));
  return parsed;
};

describe('buildAnnouncement', () => {
  it('announces the hub, each pet and each device under the namespace', () => {
    const ids = announce().map((object) => object.objectId);
    assert.deepEqual(ids, ['cats_hub', 'cats_pet_1', 'cats_device_4']);
  });

  it('puts a device config on the discovery prefix', () => {
    const pet = find(announce(), 'cats_pet_1');
    assert.equal(pet.configTopic, 'homeassistant/device/cats_pet_1/config');
  });

  it('hangs pets and devices off the hub', () => {
    const pet = find(announce(), 'cats_pet_1');
    assert.deepEqual(pet.config.device, {
      identifiers: ['cats_pet_1'],
      name: 'Luna',
      model: 'European Shorthair',
      via_device: 'cats_hub',
    });
  });

  it('gives every entity an id that does not depend on its name', () => {
    const pet = find(announce(), 'cats_pet_1');
    assert.equal(pet.config.components.weight.unique_id, 'cats_pet_1_weight');
    assert.equal(
      pet.config.components.weight.default_entity_id,
      'sensor.luna_weight',
    );
  });

  it('pairs a daily total with the midnight it restarted at', () => {
    const pet = find(announce(), 'cats_pet_1');
    const visits = pet.config.components.litterbox_visits_today;
    assert.equal(visits.state_class, 'total');
    assert.equal(
      visits.last_reset_value_template,
      '{{ value_json.day_start }}',
    );
    const state = stateOf(pet, 'cats/hub/pets/1/state');
    assert.equal(state.day_start, '2026-12-01T22:00:00.000Z');
    assert.equal(state.litterbox_visits_today, 3);
  });

  it('publishes weight in kilograms', () => {
    const state = stateOf(
      find(announce(), 'cats_pet_1'),
      'cats/hub/pets/1/state',
    );
    assert.equal(state.weight, 4.2);
  });

  it('reads an unknown time as null, not as text', () => {
    const state = stateOf(
      find(announce(), 'cats_pet_1'),
      'cats/hub/pets/1/state',
    );
    assert.equal(state.last_defecation, null);
  });

  it('announces a band as entities only when the pet has one', () => {
    const { components } = find(announce(), 'cats_pet_1');
    assert.equal(components.water_target_minimum, 'sensor');
    assert.equal(components.food_target_minimum, undefined);
  });

  it('leaves out a group nothing feeds', () => {
    const pet = luna({ sources: { ...EVERY_SOURCE, food: null } });
    const { components } = find(announce({ pets: [pet] }), 'cats_pet_1');
    assert.equal(components.food_today, undefined);
    assert.equal(components.last_meal, undefined);
  });

  it('leaves out a group the account holds back for that pet', () => {
    const objects = announce({
      selection: {
        excluded_pet_groups: [{ pet_id: 1, groups: ['litterbox'] }],
      },
    });
    const { components } = find(objects, 'cats_pet_1');
    assert.equal(components.litterbox_visits_today, undefined);
    assert.equal(components.weight, 'sensor');
  });

  it('does not announce a device the account holds back', () => {
    const objects = announce({ selection: { excluded_device_ids: [4] } });
    assert.equal(
      objects.some((object) => object.objectId === 'cats_device_4'),
      false,
    );
  });

  it('retains a camera picture beside the state of a device that has one', () => {
    const bytes = Buffer.from('jpeg');
    const device = find(
      announce({ frames: new Map([[4, bytes]]) }),
      'cats_device_4',
    );
    assert.equal(device.retained.get('cats/hub/devices/4/camera'), bytes);
    assert.equal(
      device.config.components.camera.topic,
      'cats/hub/devices/4/camera',
    );
  });

  it('gives a device without a picture no camera', () => {
    const device = find(announce(), 'cats_device_4');
    assert.equal(device.components.camera, undefined);
  });

  it('makes everything depend on the broker and on the account publishing', () => {
    const pet = find(announce(), 'cats_pet_1');
    assert.deepEqual(pet.config.availability, [
      {
        topic: 'cats/hub/availability',
        payload_available: 'online',
        payload_not_available: 'offline',
      },
      {
        topic: 'cats/hub/publishers/7/availability',
        payload_available: 'online',
        payload_not_available: 'offline',
      },
    ]);
  });

  it('takes a device offline with its own state, except what says why', () => {
    const device = find(
      announce({ devices: [fountain({ status: 'offline' })] }),
      'cats_device_4',
    );
    const state = stateOf(device, 'cats/hub/devices/4/state');
    assert.equal(state.availability, 'offline');
    assert.equal(Array.isArray(device.config.availability), true);
    assert.equal(
      Array.isArray(device.config.components.attention.availability),
      true,
    );
    assert.equal(device.config.components.water_level.availability, undefined);
  });

  it('says a device needs attention when a signal is past its threshold', () => {
    const low = signal(
      'water_level',
      { kind: 'percent', value: 2 },
      { kind: 'percent', value: 2 },
    );
    const device = find(
      announce({ devices: [fountain({ signals: [low] })] }),
      'cats_device_4',
    );
    const state = stateOf(device, 'cats/hub/devices/4/state');
    assert.equal(state.attention, 'ON');
    assert.deepEqual(state.attention_attributes, { reasons: ['water_level'] });
  });

  it('rounds a span of days to what is worth reading', () => {
    const freshness = signal('water_freshness', {
      kind: 'days',
      value: 3.4857074652777778,
    });
    const device = find(
      announce({ devices: [fountain({ signals: [freshness] })] }),
      'cats_device_4',
    );
    const state = stateOf(device, 'cats/hub/devices/4/state');
    assert.equal(state.water_freshness, 3.5);
  });

  it('numbers two signals that share a metric', () => {
    const fill = signal('feeder_fill', { kind: 'percent', value: 50 });
    const device = find(
      announce({ devices: [fountain({ signals: [fill, fill] })] }),
      'cats_device_4',
    );
    assert.equal(device.components.feeder_fill, 'sensor');
    assert.equal(device.components.feeder_fill_2, 'sensor');
  });
});

describe('withRemovals', () => {
  it('names the platform of each component that is going away', () => {
    const pet = find(announce(), 'cats_pet_1');
    const config = withRemovals(pet.config, { food_today: 'sensor' });
    assert.deepEqual(config.components.food_today, { platform: 'sensor' });
    assert.equal(config.components.weight.platform, 'sensor');
  });
});
