import type { ProviderAccountConfigModule } from './accountConfigTypes.ts';
import { genericAccountConfig } from './genericAccountConfig.ts';
import { SurePetAccountFields } from './surepet/SurePetAccountFields.tsx';
import {
  surepetDefaultConfigValues,
  surepetToConfig,
  surepetToFormValues,
} from './surepet/surepetAccountConfig.ts';
import { PetLibroAccountFields } from './petlibro/PetLibroAccountFields.tsx';
import {
  petlibroDefaultConfigValues,
  petlibroToConfig,
  petlibroToFormValues,
} from './petlibro/petlibroAccountConfig.ts';
import { InferenceAccountFields } from './inference/InferenceAccountFields.tsx';
import {
  inferenceDefaultConfigValues,
  inferenceToConfig,
  inferenceToFormValues,
} from './inference/inferenceAccountConfig.ts';
import { MqttAccountFields } from './mqtt/MqttAccountFields.tsx';
import {
  mqttDefaultConfigValues,
  mqttToConfig,
  mqttToFormValues,
} from './mqtt/mqttAccountConfig.ts';
import { HomeAssistantAccountFields } from './homeAssistant/HomeAssistantAccountFields.tsx';
import {
  homeAssistantDefaultConfigValues,
  homeAssistantToConfig,
  homeAssistantToFormValues,
} from './homeAssistant/homeAssistantAccountConfig.ts';
import { PetKitAccountFields } from './petkit/PetKitAccountFields.tsx';
import {
  petkitDefaultConfigValues,
  petkitToConfig,
  petkitToFormValues,
} from './petkit/petkitAccountConfig.ts';

/**
 * Per-provider account settings, keyed by provider name — the same shape as
 * `flows/registry.ts` for device registration.
 *
 * Generic surfaces call `getAccountConfigModule()` and never name a provider,
 * which is what AGENTS.md requires of anything outside `flows/<provider>/`.
 */
const surepetAccountConfig: ProviderAccountConfigModule = {
  defaultConfigValues: surepetDefaultConfigValues,
  toFormValues: surepetToFormValues,
  toConfig: surepetToConfig,
  Fields: SurePetAccountFields,
  note: { i18nKey: 'settings.surepet_unofficial_note', tone: 'warning' },
};

const petlibroAccountConfig: ProviderAccountConfigModule = {
  defaultConfigValues: petlibroDefaultConfigValues,
  toFormValues: petlibroToFormValues,
  toConfig: petlibroToConfig,
  Fields: PetLibroAccountFields,
  note: { i18nKey: 'settings.petlibro_unofficial_note', tone: 'warning' },
};

const inferenceAccountConfig: ProviderAccountConfigModule = {
  defaultConfigValues: inferenceDefaultConfigValues,
  toFormValues: inferenceToFormValues,
  toConfig: inferenceToConfig,
  Fields: InferenceAccountFields,
};

const mqttAccountConfig: ProviderAccountConfigModule = {
  defaultConfigValues: mqttDefaultConfigValues,
  toFormValues: mqttToFormValues,
  toConfig: mqttToConfig,
  Fields: MqttAccountFields,
  connectSubtitleKey: 'settings.mqtt_connect_subtitle',
};

const homeAssistantAccountConfig: ProviderAccountConfigModule = {
  defaultConfigValues: homeAssistantDefaultConfigValues,
  toFormValues: homeAssistantToFormValues,
  toConfig: homeAssistantToConfig,
  Fields: HomeAssistantAccountFields,
  connectSubtitleKey: 'settings.home_assistant_connect_subtitle',
};

const petkitAccountConfig: ProviderAccountConfigModule = {
  defaultConfigValues: petkitDefaultConfigValues,
  toFormValues: petkitToFormValues,
  toConfig: petkitToConfig,
  Fields: PetKitAccountFields,
  note: { i18nKey: 'settings.petkit_unofficial_note', tone: 'warning' },
};

const ACCOUNT_CONFIG_MODULES: Record<string, ProviderAccountConfigModule> = {
  surepet: surepetAccountConfig,
  petlibro: petlibroAccountConfig,
  inference: inferenceAccountConfig,
  mqtt: mqttAccountConfig,
  home_assistant: homeAssistantAccountConfig,
  petkit: petkitAccountConfig,
};

/** Always returns a usable module; unknown providers get the generic fallback. */
export function getAccountConfigModule(
  provider: string,
): ProviderAccountConfigModule {
  return ACCOUNT_CONFIG_MODULES[provider] ?? genericAccountConfig;
}

/**
 * Whether a provider has a purpose-built connect form. The connect picker only
 * offers providers that do — there is no generic "paste some JSON" path any more.
 */
export function hasAccountConfigModule(provider: string): boolean {
  return provider in ACCOUNT_CONFIG_MODULES;
}
