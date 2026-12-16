// Ported from pypetkitapi/containers.py (RegionInfo, RegionServerGroup)

import {
  keepValidItems,
  requireShape,
  type SkipItem,
} from '../../responseShape.ts';
import {
  RegionInfoCheck,
  RegionServersResponseCheck,
  type RegionInfoWire,
} from '../responseSchemas.ts';

export type RegionInfo = RegionInfoWire;

export interface RegionServerGroup {
  gateway: string;
  label: string;
  countries: string[];
  representativeCountry: string;
}

/** The region directory's entries; one that fails its check is handed to `skip`. */
export function readRegionServers(
  value: unknown,
  request: string,
  skip: SkipItem,
): RegionInfo[] {
  const reply = requireShape(RegionServersResponseCheck, value, request);
  return keepValidItems(RegionInfoCheck, reply.list, '/list', skip);
}
