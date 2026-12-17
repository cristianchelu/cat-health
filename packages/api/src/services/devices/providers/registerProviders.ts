import type { IntegrationManager } from '../IntegrationManager.ts';
import { CameraProvider } from './camera/CameraProvider.ts';
import { ESPHomeProvider } from './esphome/ESPHomeProvider.ts';
import { HomeAssistantProvider } from './homeAssistant/HomeAssistantProvider.ts';
import { InferenceProvider } from './inference/InferenceProvider.ts';
import { MqttProvider } from './mqtt/MqttProvider.ts';
import { PetKitProvider } from './petkit/PetKitProvider.ts';
import { PetLibroProvider } from './petlibro/PetLibroProvider.ts';
import { SurePetProvider } from './surepet/SurePetProvider.ts';
import { ThinginoProvider } from './thingino/ThinginoProvider.ts';

/** Every provider the app ships, shared by the server and the integration tests. */
export function registerProviders(manager: IntegrationManager): void {
  manager.registerProvider(new ESPHomeProvider());
  manager.registerProvider(new CameraProvider());
  manager.registerProvider(new ThinginoProvider());
  manager.registerProvider(new InferenceProvider());
  manager.registerProvider(new SurePetProvider());
  manager.registerProvider(new PetLibroProvider());
  manager.registerProvider(new MqttProvider());
  manager.registerProvider(new HomeAssistantProvider());
  manager.registerProvider(new PetKitProvider());
}
