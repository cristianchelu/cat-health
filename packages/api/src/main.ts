import { config } from 'dotenv';

config();

import fs from 'node:fs/promises';

import { createDb } from './database/index.ts';
import { migrateToLatest } from './database/migrate.ts';
import { getMediaPath, getMediaTempPath } from './mediaPaths.ts';
import { buildApp, registerProductionSpa } from './app.ts';

import { EventBus } from './services/devices/EventBus.ts';
import { IntegrationManager } from './services/devices/IntegrationManager.ts';
import { loadAccountOverrides } from './services/devices/accountOverrides.ts';
import { EventMediaCoordinator } from './services/media/EventMediaCoordinator.ts';
import { pruneTempFiles } from './services/media/tempFiles.ts';
import { RecognitionService } from './services/recognition/RecognitionService.ts';
import { CameraPreviewService } from './services/devices/cameraPreview/CameraPreviewService.ts';
import { DeviceControl } from './services/devices/control/DeviceControl.ts';
import { RosterReconciler } from './services/roster/RosterReconciler.ts';
import { RosterSync } from './services/roster/RosterSync.ts';
import { registerProviders } from './services/devices/providers/registerProviders.ts';

const isDev = process.env.NODE_ENV !== 'production';

await fs.mkdir(getMediaPath(), { recursive: true });
await fs.mkdir(getMediaTempPath(), { recursive: true });

const db = createDb();
await migrateToLatest(db);

const eventBus = new EventBus();
const accountOverrides = loadAccountOverrides();
for (const [accountId, override] of Object.entries(accountOverrides)) {
  if (override.config) {
    console.log(
      `Account ${accountId} runs with overridden ${Object.keys(override.config).join(', ')}`,
    );
  }
  if (override.pet_sync === false) {
    console.log(`Account ${accountId} is left out of pet sync`);
  }
}
const integrationManager = new IntegrationManager(
  db,
  eventBus,
  accountOverrides,
);

registerProviders(integrationManager);

const deviceControl = new DeviceControl({ context: integrationManager });
integrationManager.bindDeviceControl(deviceControl);
const rosterReconciler = new RosterReconciler({
  db,
  control: deviceControl,
  context: integrationManager,
});

await integrationManager.initialize();

new RosterSync({
  db,
  eventBus,
  reconciler: rosterReconciler,
  accountOverrides,
}).start();

const eventMediaCoordinator = new EventMediaCoordinator(
  db,
  eventBus,
  integrationManager.getMediaManager(),
  integrationManager,
);
await eventMediaCoordinator.initialize();

const cameraPreview = new CameraPreviewService(db, integrationManager);
integrationManager.bindPreviewCache(cameraPreview);
cameraPreview.start();

// After the coordinator: recognition reacts to the `media_ready` the
// coordinator publishes, so it has nothing to hear until that is running.
const recognitionService = new RecognitionService(db, eventBus);
await recognitionService.initialize();

// Not awaited: a neglected temp folder can take minutes to clear.
void pruneTempFiles();
setInterval(() => void pruneTempFiles(), 60 * 60 * 1000).unref();

const app = await buildApp({
  db,
  integrationManager,
  recognitionService,
  cameraPreview,
  deviceControl,
  rosterReconciler,
  eventBus,
});

if (!isDev) {
  await registerProductionSpa(app);
}

try {
  await app.listen({ port: Number(process.env.PORT || 3000), host: '0.0.0.0' });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
