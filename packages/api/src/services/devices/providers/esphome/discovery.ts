import type { DeviceType } from 'shared';
import type { DiscoveredDevice } from '../../types.ts';

const PROJECT_MATCHERS: Array<{
  type: DeviceType;
  check: (projectName: string) => boolean;
}> = [
  {
    type: 'water_fountain',
    check: (name) =>
      name.toLowerCase().includes('petlibro.plwf105') ||
      name.toLowerCase().includes('cristianchelu.petbowlmonitor'),
  },
  {
    type: 'litterbox',
    check: (name) =>
      name.toLowerCase().includes('cristianchelu.litterboxmonitor'),
  },
];

export function inferEspHomeDeviceType(projectName: string): DeviceType | null {
  const match = PROJECT_MATCHERS.find((matcher) => matcher.check(projectName));
  return match?.type ?? null;
}

const ESPHOME_MODEL_NAMES: Array<{
  check: (projectName: string) => boolean;
  modelName: string;
}> = [
  {
    check: (name) => name.toLowerCase().includes('petlibro.plwf105'),
    modelName: 'Petlibro Dockstream',
  },
  {
    check: (name) =>
      name.toLowerCase().includes('cristianchelu.petbowlmonitor'),
    modelName: 'Pet Bowl Monitor',
  },
  {
    check: (name) =>
      name.toLowerCase().includes('cristianchelu.litterboxmonitor'),
    modelName: 'Litterbox Monitor',
  },
];

export function resolveEspHomeModelName(
  projectName: string,
): string | undefined {
  const match = ESPHOME_MODEL_NAMES.find((entry) => entry.check(projectName));
  if (match) {
    return match.modelName;
  }
  if (projectName.trim()) {
    return projectName.trim();
  }
  return undefined;
}

export interface EspHomeBonjourService {
  host: string;
  name: string;
  port: number;
  txt?: Record<string, string>;
  addresses?: string[];
}

export function mapEspHomeServiceToDiscovery(
  service: EspHomeBonjourService,
): DiscoveredDevice | null {
  const host =
    service.addresses?.find((addr) => addr.includes('.')) ||
    service.addresses?.[0] ||
    service.host;

  if (!host) {
    return null;
  }

  const txt = service.txt ?? {};
  const projectName = txt.project_name ?? '';
  const version = txt.version ?? '';
  const mac = txt.mac ?? '';

  const config = {
    host,
    port: service.port,
    mac,
    version,
    projectName,
  };

  const type = inferEspHomeDeviceType(projectName);
  const modelName = resolveEspHomeModelName(projectName);
  if (!type) {
    return {
      externalId: service.host,
      name: service.name,
      ...(modelName ? { modelName } : {}),
      config,
      supported: false,
    };
  }

  return {
    externalId: service.host,
    name: service.name,
    ...(modelName ? { modelName } : {}),
    type,
    config,
    supported: true,
  };
}
