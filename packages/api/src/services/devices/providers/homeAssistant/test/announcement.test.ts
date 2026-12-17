import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { DeviceControlsDTO, DeviceSignal } from 'shared';
import { commandTopicsUnder } from '../../mqtt/mqttCommands.ts';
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
  icon: DeviceSignal['icon'] = 'water',
): DeviceSignal => ({
  key,
  label_key: 'devices.signals.water_level',
  value,
  display: { kind: 'none' },
  icon,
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
    commands: undefined,
    pets: [luna()],
    devices: [fountain()],
    selection: undefined,
    frames: new Map(),
    announced: {},
    ...overrides,
  });

/** What a publisher would have saved after announcing `objects`. */
const ledgerOf = (objects: HaObject[]): AnnouncementInput['announced'] =>
  Object.fromEntries(
    objects.map((object) => [
      object.objectId,
      { components: object.components, configs: object.configs, topics: [] },
    ]),
  );

const unread = fountain({
  signals: [signal('water_level', { kind: 'none' })],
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

  it('derives an entity id from the entity name, not its key', () => {
    const device = find(announce(), 'cats_device_4');
    assert.equal(
      device.config.components.attention.unique_id,
      'cats_device_4_attention',
    );
    assert.equal(
      device.config.components.attention.default_entity_id,
      'binary_sensor.hallway_fountain_needs_attention',
    );
  });

  it('carries when the presence began as an attribute of the presence', () => {
    const pet = find(announce(), 'cats_pet_1');
    assert.equal(pet.components.presence_since, undefined);
    const state = stateOf(pet, 'cats/hub/pets/1/state');
    assert.deepEqual(state.presence_attributes, {
      context: null,
      since: '2026-11-30T08:00:00.000Z',
    });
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

  it('draws a count without a unit with an icon of its own', () => {
    const pet = find(announce(), 'cats_pet_1');
    assert.equal(
      pet.config.components.defecations_today.icon,
      'mdi:emoticon-poop',
    );
    assert.equal(pet.config.components.presence.icon, 'mdi:cat');
  });

  it('carries an intake band as attributes of the day total', () => {
    const state = stateOf(
      find(announce(), 'cats_pet_1'),
      'cats/hub/pets/1/state',
    );
    assert.deepEqual(state.water_today_attributes, {
      target_minimum: 150,
      target_maximum: 250,
    });
    assert.deepEqual(state.food_today_attributes, {
      target_minimum: null,
      target_maximum: null,
    });
  });

  it('carries the target weight as an attribute of the weight', () => {
    const pet = luna({ targetWeightG: 3900 });
    const state = stateOf(
      find(announce({ pets: [pet] }), 'cats_pet_1'),
      'cats/hub/pets/1/state',
    );
    assert.deepEqual(state.weight_attributes, {
      measured_at: '2026-12-01T06:00:00.000Z',
      target: 3.9,
    });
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
    assert.deepEqual(state.attention_attributes, {
      level: 'now',
      reasons: ['water_level'],
    });
    assert.deepEqual(state.water_level_attributes, { tone: 'now' });
  });

  it('says how urgent a device is on its one problem sensor', () => {
    const device = find(announce(), 'cats_device_4');
    assert.equal(device.components.attention, 'binary_sensor');
    assert.equal(device.components.attention_level, undefined);
    const state = stateOf(device, 'cats/hub/devices/4/state');
    assert.deepEqual(state.attention_attributes, { level: null, reasons: [] });
  });

  it('draws a signal with the icon the app draws it with', () => {
    const device = find(announce(), 'cats_device_4');
    assert.equal(device.config.components.water_level.icon, 'mdi:water');
  });

  it('leaves the icon of a battery to Home Assistant, which fills it as it drains', () => {
    const battery = signal(
      'battery',
      { kind: 'percent', value: 80 },
      undefined,
      'battery',
    );
    const { components } = find(
      announce({ devices: [fountain({ signals: [battery] })] }),
      'cats_device_4',
    ).config;
    assert.equal(components.battery.device_class, 'battery');
    assert.equal(components.battery.icon, undefined);
    assert.equal(components.battery.entity_category, 'diagnostic');
  });

  it('adds signal strength switched off', () => {
    const strength = signal(
      'signal_strength',
      { kind: 'number', value: -60, unit: 'dBm' },
      undefined,
      'signal',
    );
    const { components } = find(
      announce({ devices: [fountain({ signals: [strength] })] }),
      'cats_device_4',
    ).config;
    assert.equal(components.signal_strength.enabled_by_default, false);
    assert.equal(components.water_level, undefined);
  });

  it('leaves a reading switched on', () => {
    const { components } = find(announce(), 'cats_device_4').config;
    assert.equal(components.water_level.enabled_by_default, undefined);
  });

  it('states a word without the signal name in front of it', () => {
    const recording = signal('recording', {
      kind: 'text',
      key: 'devices.signals.values.recording_idle',
    });
    const device = find(
      announce({ devices: [fountain({ signals: [recording] })] }),
      'cats_device_4',
    );
    assert.equal(stateOf(device, 'cats/hub/devices/4/state').recording, 'idle');
  });

  it('announces a fault as a problem that is on while the fault is there', () => {
    const pump = signal('pump_fault', { kind: 'flag', on: true });
    const device = find(
      announce({ devices: [fountain({ signals: [pump] })] }),
      'cats_device_4',
    );
    assert.equal(device.config.components.pump_fault.device_class, 'problem');
    assert.equal(stateOf(device, 'cats/hub/devices/4/state').pump_fault, 'ON');
  });

  it('announces a pet at the device as occupancy', () => {
    const pump = signal('pet_present', { kind: 'flag', on: true });
    const device = find(
      announce({ devices: [fountain({ signals: [pump] })] }),
      'cats_device_4',
    );
    assert.equal(
      device.config.components.pet_present.device_class,
      'occupancy',
    );
    assert.equal(stateOf(device, 'cats/hub/devices/4/state').pet_present, 'ON');
  });

  it('counts what accumulates until the device is reset as an increasing total', () => {
    const waste = signal('waste_since_scoop', {
      kind: 'number',
      value: 42,
      unit: 'g',
    });
    const { components } = find(
      announce({ devices: [fountain({ signals: [waste] })] }),
      'cats_device_4',
    ).config;
    assert.equal(components.waste_since_scoop.state_class, 'total_increasing');
    assert.equal(components.waste_since_scoop.device_class, 'weight');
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

describe('signal names', () => {
  it('names a signal as the app labels it', () => {
    const food: DeviceSignal = {
      ...signal('feeder_fill', { kind: 'percent', value: 40 }),
      label_key: 'devices.signals.feeder_fill',
    };
    const device = find(
      announce({ devices: [fountain({ signals: [food] })] }),
      'cats_device_4',
    );

    assert.equal(device.config.components.feeder_fill.name, 'Food');
  });

  it('publishes each hopper of a split reading on its own, named for it', () => {
    const hoppers: DeviceSignal = {
      key: 'feeder_fill',
      label_key: 'devices.signals.feeder_fill',
      value: { kind: 'none' },
      display: {
        kind: 'split',
        cells: [
          {
            label_key: 'devices.signals.cells.hopper_1',
            value: { kind: 'text', key: 'devices.signals.values.food_low' },
            display: { kind: 'segments', lit: 2, of: 3 },
          },
          {
            label_key: 'devices.signals.cells.hopper_2',
            value: {
              kind: 'text',
              key: 'devices.signals.values.food_sufficient',
            },
            display: { kind: 'segments', lit: 3, of: 3 },
          },
        ],
      },
      icon: 'food',
      category: 'primary',
    };
    const device = find(
      announce({ devices: [fountain({ signals: [hoppers] })] }),
      'cats_device_4',
    );

    assert.deepEqual(
      [
        device.config.components.feeder_fill_1.name,
        device.config.components.feeder_fill_2.name,
      ],
      ['Food Hopper 1', 'Food Hopper 2'],
    );
  });
});

describe('a signal the device has not read yet', () => {
  it('keeps the settings it was announced with', () => {
    const before = find(announce(), 'cats_device_4');
    const after = find(
      announce({ devices: [unread], announced: ledgerOf(announce()) }),
      'cats_device_4',
    );
    assert.deepEqual(
      after.config.components.water_level,
      before.config.components.water_level,
    );
  });

  it('reads unknown', () => {
    const after = find(
      announce({ devices: [unread], announced: ledgerOf(announce()) }),
      'cats_device_4',
    );
    assert.equal(stateOf(after, 'cats/hub/devices/4/state').water_level, null);
  });

  it('waits for a value when it was never announced', () => {
    const device = find(announce({ devices: [unread] }), 'cats_device_4');
    assert.equal(device.config.components.water_level, undefined);
  });

  it('waits for a value when the ledger kept only its platform', () => {
    const platformsOnly = Object.fromEntries(
      Object.entries(ledgerOf(announce())).map(([id, entry]) => [
        id,
        { components: entry.components, topics: entry.topics },
      ]),
    );
    const device = find(
      announce({ devices: [unread], announced: platformsOnly }),
      'cats_device_4',
    );
    assert.equal(device.config.components.water_level, undefined);
  });
});

describe('device controls', () => {
  const commands = commandTopicsUnder('cats/hub');
  const controls: DeviceControlsDTO = {
    settings: [
      {
        key: 'dev:switch.pump',
        label: { text: 'Pump' },
        type: { kind: 'boolean' },
        placement: 'control',
        group: 'primary',
        value: true,
      },
      {
        key: 'dev:number.flow',
        label: { text: 'Flow' },
        type: { kind: 'number', min: 1, max: 5, step: 1, unit: 'L/h' },
        placement: 'setting',
        group: 'config',
        value: 3,
      },
      {
        key: 'lid_close_delay',
        label: { i18n: 'devices.controls.settings.lid_close_delay' },
        type: {
          kind: 'enum',
          options: [
            { value: 'fast', label: { text: 'fast' } },
            { value: 'slow', label: { text: 'slow' } },
          ],
        },
        placement: 'setting',
        group: 'config',
        value: 'fast',
      },
    ],
    actions: [
      {
        key: 'dev:button.reset_filter',
        label: { text: 'Reset filter' },
        args: {},
        confirm: false,
        available: true,
        group: 'primary',
      },
      {
        key: 'tare',
        label: { i18n: 'devices.controls.actions.tare' },
        args: {
          side: {
            kind: 'enum',
            options: [
              { value: 'left', label: { text: 'left' } },
              { value: 'right', label: { text: 'right' } },
            ],
          },
        },
        confirm: false,
        available: true,
        group: 'primary',
      },
      {
        key: 'dev:button.restart',
        label: { text: 'Restart' },
        args: {},
        confirm: true,
        available: true,
        group: 'diagnostic',
      },
      {
        key: 'dev:button.a/b',
        label: { text: 'Unaddressable' },
        args: {},
        confirm: false,
        available: true,
        group: 'primary',
      },
    ],
    procedures: [],
  };
  const announced = (withCommands = true) =>
    find(
      announce({
        commands: withCommands ? commands : undefined,
        devices: [fountain({ controls })],
      }),
      'cats_device_4',
    );

  it('announces no control while the broker does not carry commands', () => {
    assert.equal(
      Object.keys(announced(false).components).some((id) =>
        id.startsWith('control_'),
      ),
      false,
    );
  });

  it('announces a switch that writes true or false to the setting', () => {
    const device = announced();
    const pump = device.config.components.control_dev_switch_pump;
    assert.equal(pump.platform, 'switch');
    assert.equal(
      pump.command_topic,
      'cats/hub/devices/4/settings/dev:switch.pump/set',
    );
    assert.equal(pump.payload_on, 'true');
    const state = stateOf(device, 'cats/hub/devices/4/state');
    assert.equal(state.control_dev_switch_pump, true);
  });

  it('announces a number with the bounds the device declares', () => {
    const flow = announced().config.components.control_dev_number_flow;
    assert.equal(flow.platform, 'number');
    assert.equal(flow.min, 1);
    assert.equal(flow.max, 5);
    assert.equal(flow.unit_of_measurement, 'L/h');
    assert.equal(flow.entity_category, 'config');
  });

  it('adds a setup control switched off', () => {
    const flow = announced().config.components.control_dev_number_flow;
    assert.equal(flow.enabled_by_default, false);
  });

  it('leaves a primary control switched on', () => {
    const pump = announced().config.components.control_dev_switch_pump;
    assert.equal(pump.enabled_by_default, undefined);
    assert.equal(pump.default_entity_id, 'switch.hallway_fountain_pump');
  });

  it('names a control the app knows in its own words', () => {
    const delay = announced().config.components.control_lid_close_delay;
    assert.equal(delay.platform, 'select');
    assert.equal(delay.name, 'Lid close delay');
    assert.deepEqual(delay.options, ['fast', 'slow']);
  });

  it('announces a button for an action that takes nothing', () => {
    const reset = announced().config.components.control_dev_button_reset_filter;
    assert.equal(reset.platform, 'button');
    assert.equal(
      reset.command_topic,
      'cats/hub/devices/4/actions/dev:button.reset_filter/run',
    );
    assert.equal(reset.payload_press, '{}');
  });

  it('announces a button per option of an action that takes one choice', () => {
    const { components } = announced().config;
    assert.equal(components.control_tare_left.name, 'Zero scale left');
    assert.equal(
      components.control_tare_right.payload_press,
      '{"side":"right"}',
    );
  });

  it('leaves an action that asks for confirmation to the app', () => {
    assert.equal(announced().components.control_dev_button_restart, undefined);
  });

  it('leaves out a control whose key cannot be a topic level', () => {
    assert.equal(announced().components.control_dev_button_a_b, undefined);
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
