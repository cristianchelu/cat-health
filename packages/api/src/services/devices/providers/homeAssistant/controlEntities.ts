import type {
  ActionDescriptor,
  ControlGroup,
  ControlLabel,
  DeviceControlsDTO,
  KnownActionKey,
  KnownSettingKey,
  SettingDescriptor,
} from 'shared';
import type { MqttCommandTopics } from '../../types.ts';
import type { HaEntity } from './entities.ts';

/** What the controls the app itself names are called in Home Assistant. */
const KNOWN_NAMES: Record<KnownSettingKey | KnownActionKey, string> = {
  lid_close_delay: 'Lid close delay',
  bowls: 'Bowls',
  pets: 'Pets',
  tare: 'Tare',
  food_refilled: 'Food refilled',
  feed: 'Feed now',
  desiccant_replaced: 'Desiccant replaced',
};

/** Bounds for a number the device leaves open; Home Assistant needs some. */
const OPEN_MIN = -1_000_000_000;
const OPEN_MAX = 1_000_000_000;

const TRUE = 'true';
const FALSE = 'false';

const isKnownName = (key: string): key is keyof typeof KNOWN_NAMES =>
  key in KNOWN_NAMES;

function labelText(key: string, label: ControlLabel): string {
  if ('text' in label) return label.text;
  return isKnownName(key) ? KNOWN_NAMES[key] : key;
}

/** Component ids take letters, digits, `_` and `-` only. */
const componentKey = (...parts: string[]) =>
  ['control', ...parts].join('_').replace(/[^a-zA-Z0-9_-]+/g, '_');

/**
 * A control filed under config or diagnostic is setup (calibration, a bowl's
 * empty weight, an interval set once), so Home Assistant adds it switched off
 * for whoever wants to reach it.
 */
function category(group: ControlGroup): Record<string, unknown> {
  if (group === 'primary') return {};
  return { entity_category: group, enabled_by_default: false };
}

function settingEntity(
  setting: SettingDescriptor & { value: unknown },
  commandTopic: string,
): HaEntity | null {
  const base = {
    key: componentKey(setting.key),
    name: labelText(setting.key, setting.label),
    value: setting.value,
  };
  const common = { command_topic: commandTopic, ...category(setting.group) };
  const { type } = setting;

  if (type.kind === 'boolean') {
    return {
      ...base,
      platform: 'switch',
      config: {
        ...common,
        value_template: `{{ value_json.${base.key} | tojson }}`,
        payload_on: TRUE,
        payload_off: FALSE,
        state_on: TRUE,
        state_off: FALSE,
      },
    };
  }
  if (type.kind === 'number') {
    const open = type.min === undefined || type.max === undefined;
    return {
      ...base,
      platform: 'number',
      config: {
        ...common,
        min: type.min ?? OPEN_MIN,
        max: type.max ?? OPEN_MAX,
        ...(type.step !== undefined ? { step: type.step } : {}),
        ...(type.unit ? { unit_of_measurement: type.unit } : {}),
        mode: open ? 'box' : 'auto',
      },
    };
  }
  if (type.kind === 'enum') {
    return {
      ...base,
      platform: 'select',
      config: {
        ...common,
        options: type.options.map((option) => option.value),
        // An option such as `1` must arrive as the word, not a number.
        command_template: '{{ value | tojson }}',
      },
    };
  }
  return null;
}

/**
 * Buttons for an action: one when it takes nothing, one per option when it
 * takes a single choice (tare left, right, both). Anything that needs a
 * value typed in, or a confirmation, is left to the app.
 */
function actionEntities(
  action: ActionDescriptor,
  commandTopic: string,
): HaEntity[] {
  if (action.confirm) return [];
  const name = labelText(action.key, action.label);
  const common = { command_topic: commandTopic, ...category(action.group) };
  const args = Object.entries(action.args);

  if (args.length === 0) {
    return [
      {
        key: componentKey(action.key),
        name,
        platform: 'button',
        config: { ...common, payload_press: '{}' },
      },
    ];
  }
  if (args.length !== 1) return [];
  const [[arg, type]] = args;
  if (type.kind !== 'enum') return [];
  return type.options.map((option) => ({
    key: componentKey(action.key, option.value),
    name: `${name} ${option.value}`,
    platform: 'button',
    config: {
      ...common,
      payload_press: JSON.stringify({ [arg]: option.value }),
    },
  }));
}

/**
 * The device's settings and actions as Home Assistant entities that publish
 * to the broker's command topics. A control whose key cannot be written into
 * a topic is left out.
 */
export function controlEntities(
  deviceId: number,
  controls: DeviceControlsDTO,
  topics: MqttCommandTopics,
): HaEntity[] {
  const entities: HaEntity[] = [];
  for (const setting of controls.settings) {
    const topic = topics.setting(deviceId, setting.key);
    const entity = topic ? settingEntity(setting, topic) : null;
    if (entity) entities.push(entity);
  }
  for (const action of controls.actions) {
    const topic = topics.action(deviceId, action.key);
    if (topic) entities.push(...actionEntities(action, topic));
  }
  return entities;
}
