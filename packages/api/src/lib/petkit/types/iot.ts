// Ported from pypetkitapi/containers.py (IotInfo, NewIotInfo)

import { requireShape } from '../../responseShape.ts';
import {
  IotConfigResponseCheck,
  IotInfoCheck,
  NestedIotConfigCheck,
  type IotInfoWire,
} from '../responseSchemas.ts';

export type IotInfo = IotInfoWire;

/**
 * The IoT MQTT config a reply carries: PetKit's own when the v2 endpoint
 * names one, else Aliyun's, else the bare v1 config; null when it names none.
 */
export function readIotConfig(value: unknown, request: string): IotInfo | null {
  const reply = requireShape(IotConfigResponseCheck, value, request);
  if ('ali' in reply || 'petkit' in reply) {
    const nested = requireShape(NestedIotConfigCheck, reply, request);
    return nested.petkit ?? nested.ali ?? null;
  }
  const config = requireShape(IotInfoCheck, reply, request);
  if (config.deviceName == null && config.mqttHost == null) return null;
  return config;
}
