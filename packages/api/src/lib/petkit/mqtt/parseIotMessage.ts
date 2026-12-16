// Derived from homeassistant_petkit/iot_mqtt.py (message parsing helpers)

import { isRecord } from 'shared';

export interface MqttInnerContent {
  innerType: number | string | null;
  snapshot: Record<string, unknown> | null;
  content: unknown;
  payload: unknown;
  raw: Record<string, unknown>;
}

export interface MqttPayload {
  contentAsString: string | null;
  from: string | null;
  to: string | null;
  time: number | null;
  timestamp: number | null;
  inner: MqttInnerContent | null;
  raw: Record<string, unknown>;
}

export interface ParsedIotMessage {
  deviceName: string | null;
  timestamp: number | null;
  messageType: string | null;
  payload: MqttPayload | null;
  raw: Record<string, unknown>;
}

function readUsernameField(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (isRecord(value) && typeof value.username === 'string') {
    return value.username;
  }
  return null;
}

function readInnerType(value: unknown): number | string | null {
  return typeof value === 'number' || typeof value === 'string' ? value : null;
}

function parseInnerContent(
  text: string | null | undefined,
): MqttInnerContent | null {
  if (!text) return null;

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }

  if (!isRecord(data)) return null;

  return {
    innerType: readInnerType(data.type),
    snapshot: isRecord(data.snapshot) ? data.snapshot : null,
    content: data.content ?? null,
    payload: data.payload ?? null,
    raw: data,
  };
}

/** A PetKit IoT frame, or null when it is not a JSON object. */
export function parseIotMessage(payloadText: string): ParsedIotMessage | null {
  let data: unknown;
  try {
    data = JSON.parse(payloadText);
  } catch {
    return null;
  }

  if (!isRecord(data)) return null;

  const record = data;
  const payloadRecord = record.payload;
  let mqttPayload: MqttPayload | null = null;

  if (isRecord(payloadRecord)) {
    const contentStr =
      typeof payloadRecord.contentAsString === 'string'
        ? payloadRecord.contentAsString
        : null;

    mqttPayload = {
      contentAsString: contentStr,
      from: readUsernameField(payloadRecord.from),
      to: readUsernameField(payloadRecord.to),
      time: typeof payloadRecord.time === 'number' ? payloadRecord.time : null,
      timestamp:
        typeof payloadRecord.timestamp === 'number'
          ? payloadRecord.timestamp
          : null,
      inner: parseInnerContent(contentStr),
      raw: payloadRecord,
    };
  }

  return {
    deviceName:
      typeof record.deviceName === 'string' ? record.deviceName : null,
    timestamp: typeof record.timestamp === 'number' ? record.timestamp : null,
    messageType: typeof record.type === 'string' ? record.type : null,
    payload: mqttPayload,
    raw: record,
  };
}
