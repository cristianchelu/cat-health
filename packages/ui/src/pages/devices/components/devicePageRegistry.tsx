/* eslint-disable react-refresh/only-export-components -- Registry intentionally colocates private view adapters with resolution logic. */
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  DEVICE_SIGNAL_KEYS,
  parseWithSchema,
  SurePetDeviceStateSchema,
  type EntityDTO,
  type GetDeviceResponseDTO,
} from 'shared';
import { isOffline } from '@/lib/deviceSignalRanking';
import { DeviceSignalsView } from './DeviceSignalsView';
import { ESPHomeView } from './ESPHomeView';
import { SureFeederView } from './SureFeederView';
import { PetKitView } from './petkit/PetKitView';
import { parsePetKitDeviceState } from './petkit/parsePetKitDeviceState';

export interface DevicePageContext {
  device: GetDeviceResponseDTO;
  entities?: EntityDTO[];
  sensors?: Record<string, unknown>;
}

export type DevicePageComponent = React.ComponentType<DevicePageContext>;

interface DevicePageRegistration {
  id: string;
  provider?: string;
  model?: string;
  type?: GetDeviceResponseDTO['type'];
  component: DevicePageComponent;
}

type DevicePageMatch = 'provider-model' | 'provider-type' | 'provider' | 'type';

const ESPHOME_WATER_BOWL_MODEL = 'CristianChelu.PetBowlMonitor';
const PETLIBRO_FOUNTAIN_MODEL = 'Petlibro.PLWF105';
const pageResolutionOrder: DevicePageMatch[] = [
  'provider-model',
  'provider-type',
  'provider',
  'type',
];

/** Presence, which the page header already states. */
const PRESENCE_KEYS: ReadonlySet<string> = new Set([
  DEVICE_SIGNAL_KEYS.OFFLINE,
  DEVICE_SIGNAL_KEYS.LAST_SEEN,
]);

/** Any device no provider draws its own view of: its signals, one tile each. */
const SignalsDevicePage: DevicePageComponent = ({ device }) => {
  const { t } = useTranslation();
  const signals = device.signals ?? [];
  return (
    <DeviceSignalsView
      readings={signals
        .filter((signal) => !PRESENCE_KEYS.has(signal.key))
        .map((signal, index) => ({
          key: `${signal.key}-${index}`,
          label: t(signal.label_key),
          value: signal.value,
        }))}
      stale={isOffline(signals)}
      emptyMessage={t('devices.signals.no_readings')}
    />
  );
};

const ESPHomeDevicePage: DevicePageComponent = ({
  device,
  entities,
  sensors,
}) => {
  return (
    <ESPHomeView
      deviceId={device.id}
      entities={entities ?? []}
      sensors={sensors}
      controls={device.controls}
    />
  );
};

const SureFeederDevicePage: DevicePageComponent = ({ device }) => {
  const state = parseWithSchema(SurePetDeviceStateSchema, device.state);
  return (
    <SureFeederView
      deviceId={device.id}
      state={state}
      actions={device.controls?.actions ?? []}
      procedures={device.controls?.procedures ?? []}
    />
  );
};

const PetKitDevicePage: DevicePageComponent = ({ device }) => {
  const state = parsePetKitDeviceState(device.state);
  return (
    <PetKitView deviceId={device.id} deviceType={device.type} state={state} />
  );
};

const devicePageRegistry: DevicePageRegistration[] = [
  {
    id: 'esphome-water-bowl-model',
    provider: 'esphome',
    model: ESPHOME_WATER_BOWL_MODEL,
    component: ESPHomeDevicePage,
  },
  {
    id: 'esphome-petlibro-fountain-model',
    provider: 'esphome',
    model: PETLIBRO_FOUNTAIN_MODEL,
    component: ESPHomeDevicePage,
  },
  {
    id: 'esphome-water-fountain-type',
    provider: 'esphome',
    type: 'water_fountain',
    component: ESPHomeDevicePage,
  },
  {
    id: 'esphome-provider-fallback',
    provider: 'esphome',
    component: ESPHomeDevicePage,
  },
  {
    id: 'surepet-feeder',
    provider: 'surepet',
    type: 'feeder',
    component: SureFeederDevicePage,
  },
  {
    id: 'petkit-litterbox',
    provider: 'petkit',
    type: 'litterbox',
    component: PetKitDevicePage,
  },
  {
    id: 'petkit-feeder',
    provider: 'petkit',
    type: 'feeder',
    component: PetKitDevicePage,
  },
];

const registrationMatchesDevice = (
  registration: DevicePageRegistration,
  device: GetDeviceResponseDTO,
  model: string | undefined,
): boolean => {
  if (registration.provider && registration.provider !== device.provider) {
    return false;
  }

  if (registration.model && registration.model !== model) {
    return false;
  }

  if (registration.type && registration.type !== device.type) {
    return false;
  }

  return true;
};

const registrationMatchesResolutionStep = (
  registration: DevicePageRegistration,
  match: DevicePageMatch,
): boolean => {
  switch (match) {
    case 'provider-model':
      return Boolean(registration.provider && registration.model);
    case 'provider-type':
      return Boolean(
        registration.provider && registration.type && !registration.model,
      );
    case 'provider':
      return Boolean(
        registration.provider && !registration.model && !registration.type,
      );
    case 'type':
      return Boolean(
        registration.type && !registration.provider && !registration.model,
      );
  }
};

export const resolveDevicePage = (
  device: GetDeviceResponseDTO,
): DevicePageComponent => {
  const model = device.model ?? undefined;

  for (const match of pageResolutionOrder) {
    const registration = devicePageRegistry.find((candidate) => {
      return (
        registrationMatchesDevice(candidate, device, model) &&
        registrationMatchesResolutionStep(candidate, match)
      );
    });

    if (registration) {
      return registration.component;
    }
  }

  return SignalsDevicePage;
};
