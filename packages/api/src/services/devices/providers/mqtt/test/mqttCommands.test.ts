import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { commandTopicsUnder, parseMqttCommand } from '../mqttCommands.ts';

const root = 'cats/hub';
const parse = (topic: string, payload = '') =>
  parseMqttCommand(root, topic, Buffer.from(payload));

describe('parseMqttCommand', () => {
  it('reads a setting and its JSON value', () => {
    assert.deepEqual(
      parse('cats/hub/devices/4/settings/dev:number.flow/set', '3'),
      {
        kind: 'setting',
        deviceId: 4,
        key: 'dev:number.flow',
        value: 3,
      },
    );
  });

  it('takes an empty action payload as no arguments', () => {
    assert.deepEqual(parse('cats/hub/devices/4/actions/tare/run'), {
      kind: 'action',
      deviceId: 4,
      key: 'tare',
      args: {},
    });
  });

  it('refuses action arguments that are not an object', () => {
    assert.match(
      String(parse('cats/hub/devices/4/actions/tare/run', 'left')),
      /JSON object/,
    );
  });

  it('refuses a setting command with no value', () => {
    assert.match(
      String(parse('cats/hub/devices/4/settings/dev:switch.pump/set')),
      /no value/,
    );
  });

  it('is not a command on any other topic under the hub', () => {
    assert.equal(parse('cats/hub/devices/4/state', '{}'), null);
    assert.equal(parse('cats/hub/devices/x/actions/tare/run'), null);
    assert.equal(parse('cats/hub/devices/4/actions/tare/press'), null);
  });
});

describe('commandTopicsUnder', () => {
  it('gives no topic to a key that holds a separator or a wildcard', () => {
    const topics = commandTopicsUnder(root);
    assert.equal(topics.setting(4, 'a/b'), null);
    assert.equal(topics.action(4, 'a+'), null);
  });
});
