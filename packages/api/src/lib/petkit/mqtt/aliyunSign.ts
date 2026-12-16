// Derived from homeassistant_petkit/iot_mqtt.py (_aliyun_mqtt_sign, _parse_mqtt_host)

import { createHmac } from 'node:crypto';

export interface AliyunMqttCredentials {
  clientId: string;
  username: string;
  password: string;
}

export interface MqttEndpoint {
  host: string;
  port: number;
}

const HOST_PORT_RE = /^(?<host>.+?)(?::(?<port>\d+))?$/;
const SCHEME_RE = /^(?:tcp|ssl|mqtt|mqtts|tls):\/\//i;

/** Aliyun's TLS port, which PetKit's IoT brokers are reached on. */
export const ALIYUN_MQTT_TLS_PORT = 8883;
const ALIYUN_MQTT_PLAIN_PORT = 1883;

export function signAliyunMqttCredentials(options: {
  productKey: string;
  deviceName: string;
  deviceSecret: string;
  clientId?: string;
}): AliyunMqttCredentials {
  const clientId = options.clientId ?? options.deviceName;
  const content = `clientId${clientId}deviceName${options.deviceName}productKey${options.productKey}`;
  const password = createHmac('sha256', options.deviceSecret)
    .update(content)
    .digest('hex');

  return {
    // securemode=2 is Aliyun's TLS mode; 3 is its plain-TCP one.
    clientId: `${clientId}|securemode=2,signmethod=hmacsha256|`,
    username: `${options.deviceName}&${options.productKey}`,
    password,
  };
}

/**
 * The broker a config's `mqttHost` names. The cloud still hands out the
 * plain port 1883 on some accounts; the broker is reached over TLS, on 8883.
 */
export function parseMqttHost(
  raw: string,
  defaultPort = ALIYUN_MQTT_TLS_PORT,
): MqttEndpoint {
  let value = (raw ?? '').trim();
  if (!value) {
    throw new Error('Empty mqtt host');
  }

  value = value.replace(SCHEME_RE, '');

  const match = HOST_PORT_RE.exec(value);
  if (!match?.groups?.host) {
    throw new Error(`Invalid mqtt host: ${raw}`);
  }

  const host = match.groups.host.trim();
  const named = match.groups.port
    ? Number.parseInt(match.groups.port, 10)
    : defaultPort;
  const port =
    named === ALIYUN_MQTT_PLAIN_PORT && defaultPort === ALIYUN_MQTT_TLS_PORT
      ? ALIYUN_MQTT_TLS_PORT
      : named;

  if (!host || host.startsWith(':')) {
    throw new Error(`Invalid mqtt host: ${raw}`);
  }

  return { host, port };
}

export function buildPetkitSubscribeTopic(iot: {
  productKey: string;
  deviceName: string;
}): string {
  return `/${iot.productKey}/${iot.deviceName}/user/get`;
}

export function buildPetkitWillTopic(iot: {
  productKey: string;
  deviceName: string;
}): string {
  return `/${iot.productKey}/${iot.deviceName}/user/update`;
}
