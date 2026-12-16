/**
 * Serves the PetKit fake cloud on localhost, for a dev API started with
 * `PETKIT_API_BASE_URL` pointing here. Usage and scenarios are in
 * `src/services/devices/providers/petkit/README.md`.
 *
 *   npm run fake-cloud:petkit -w api -- [--port=8127] [--feed-every=5]
 *     [--refuse-login] [--reshape]
 */
import { runFakeCloudServer } from '../../../test/helpers/fakeCloud/fakeCloudServer.ts';
import {
  createPetKitFakeCloud,
  petKitControls,
} from '../../services/devices/providers/petkit/test/fakeCloud.ts';

await runFakeCloudServer({
  name: 'petkit-fake',
  defaultPort: 8127,
  create: (timers) => {
    const cloud = createPetKitFakeCloud();
    return {
      handle: cloud.handle,
      state: cloud.state,
      controls: petKitControls(cloud, timers),
      devices: cloud.deviceIds.map(String),
    };
  },
  flags: {
    'feed-every': { type: 'string', action: 'feed-every', param: 'minutes' },
    'refuse-login': { type: 'boolean', action: 'refuse-login' },
    reshape: { type: 'boolean', action: 'reshape' },
  },
});
