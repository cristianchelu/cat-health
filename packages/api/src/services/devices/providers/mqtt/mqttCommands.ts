import type { MqttCommandTopics } from '../../types.ts';

/** A command received on an account's hub node, decoded but not yet validated. */
export type MqttCommand =
  | { kind: 'setting'; deviceId: number; key: string; value: unknown }
  | {
      kind: 'action';
      deviceId: number;
      key: string;
      args: Record<string, unknown>;
    };

const SETTING_VERB = 'set';
const ACTION_VERB = 'run';

/** A control key can name a topic level only when it holds no separator or wildcard. */
const isTopicLevel = (key: string) => key !== '' && !/[/+#\0]/.test(key);

/**
 * Where an account takes commands, under its hub node:
 * `<root>/devices/<id>/settings/<key>/set` with the new value, and
 * `<root>/devices/<id>/actions/<key>/run` with the arguments.
 */
export function commandTopicsUnder(root: string): MqttCommandTopics {
  return {
    setting: (deviceId, key) =>
      isTopicLevel(key)
        ? `${root}/devices/${deviceId}/settings/${key}/${SETTING_VERB}`
        : null,
    action: (deviceId, key) =>
      isTopicLevel(key)
        ? `${root}/devices/${deviceId}/actions/${key}/${ACTION_VERB}`
        : null,
  };
}

/** JSON when it parses, otherwise the text itself, so `left` and `"left"` both read as the word. */
function decodeValue(payload: Buffer): unknown {
  const text = payload.toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The command a message under `root` carries. Null when the topic is not a
 * command topic at all; a string saying why when it is one that cannot be
 * read.
 */
export function parseMqttCommand(
  root: string,
  topic: string,
  payload: Buffer,
): MqttCommand | string | null {
  if (!topic.startsWith(`${root}/devices/`)) return null;
  const levels = topic.slice(root.length + 1).split('/');
  if (levels.length !== 5) return null;
  const [, id, group, key, verb] = levels;
  const deviceId = Number(id);
  if (!Number.isInteger(deviceId) || deviceId <= 0) return null;

  if (group === 'settings' && verb === SETTING_VERB) {
    if (payload.length === 0) return `${topic} carries no value`;
    return { kind: 'setting', deviceId, key, value: decodeValue(payload) };
  }
  if (group === 'actions' && verb === ACTION_VERB) {
    const args = payload.length === 0 ? {} : decodeValue(payload);
    if (!isRecord(args)) return `${topic} takes a JSON object of arguments`;
    return { kind: 'action', deviceId, key, args };
  }
  return null;
}
