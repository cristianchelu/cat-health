import type {
  DeviceType,
  PostDeviceRequestDTO,
  ProviderAccountDTO,
} from 'shared';
import type { ImportableDevice } from '../wizardTypes';
import type { AddDeviceFlow } from './types';
import { DefaultRegisterDeviceForm } from './DefaultRegisterDeviceForm';
import { CameraRegisterDeviceForm } from './CameraRegisterDeviceForm';
import { EsphomeRegisterDeviceForm } from './EsphomeRegisterDeviceForm';
import { SurePetRegisterDeviceForm } from './surepet/SurePetRegisterDeviceForm';
import { PetLibroRegisterDeviceForm } from './petlibro/PetLibroRegisterDeviceForm';
import { ThinginoRegisterDeviceForm } from './thingino/ThinginoRegisterDeviceForm';
import { PetKitRegisterDeviceForm } from './petkit/PetKitRegisterDeviceForm';

const ALL_DEVICE_TYPES: readonly DeviceType[] = [
  'litterbox',
  'feeder',
  'water_fountain',
  'camera',
];

/** A discovered device registered exactly as discovery described it. */
function importAsDiscovered(
  account: ProviderAccountDTO,
  device: ImportableDevice,
): PostDeviceRequestDTO {
  return {
    provider_account_id: account.id,
    external_id: device.externalId,
    name: device.name,
    type: device.type,
    config: device.config,
  };
}

const defaultFlow: AddDeviceFlow = {
  supportedTypes: ALL_DEVICE_TYPES,
  RegisterDeviceForm: DefaultRegisterDeviceForm,
};

const cameraFlow: AddDeviceFlow = {
  supportedTypes: ['camera'],
  RegisterDeviceForm: CameraRegisterDeviceForm,
};

const esphomeFlow: AddDeviceFlow = {
  allowsDirectRegistration: true,
  supportedTypes: ['litterbox', 'water_fountain'],
  RegisterDeviceForm: EsphomeRegisterDeviceForm,
};

const surepetFlow: AddDeviceFlow = {
  supportedTypes: ['feeder'],
  RegisterDeviceForm: SurePetRegisterDeviceForm,
  /*
   * SurePetRegisterDeviceForm collects only a name, defaulted to the
   * discovered one, so importing directly loses nothing but the chance to
   * rename — which /settings/devices/:id already handles. That makes discovery
   * multi-select for this provider while esphome, whose form genuinely asks
   * for a device type and per-type settings, stays single-select.
   */
  buildDeviceFromDiscovery: importAsDiscovered,
};

/** Like `surepetFlow`, the form asks only for a name. */
const petlibroFlow: AddDeviceFlow = {
  supportedTypes: ['feeder', 'water_fountain', 'litterbox'],
  RegisterDeviceForm: PetLibroRegisterDeviceForm,
  buildDeviceFromDiscovery: importAsDiscovered,
};

const thinginoFlow: AddDeviceFlow = {
  allowsDirectRegistration: true,
  supportedTypes: ['camera'],
  RegisterDeviceForm: ThinginoRegisterDeviceForm,
};

const petkitFlow: AddDeviceFlow = {
  supportedTypes: ['litterbox', 'feeder'],
  RegisterDeviceForm: PetKitRegisterDeviceForm,
  /*
   * PetKitRegisterDeviceForm collects only a name, defaulted to the
   * discovered one, so importing directly loses nothing but the chance to
   * rename — which /settings/devices/:id already handles.
   */
  buildDeviceFromDiscovery: importAsDiscovered,
};

const PROVIDER_FLOWS: Record<string, AddDeviceFlow> = {
  camera: cameraFlow,
  thingino: thinginoFlow,
  esphome: esphomeFlow,
  surepet: surepetFlow,
  petlibro: petlibroFlow,
  petkit: petkitFlow,
};

export function getFlow(provider: string): AddDeviceFlow {
  return PROVIDER_FLOWS[provider] ?? defaultFlow;
}
