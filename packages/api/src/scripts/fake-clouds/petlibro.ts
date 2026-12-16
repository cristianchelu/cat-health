/**
 * Serves the PetLibro replay cloud on localhost, for a dev API started with
 * `PETLIBRO_API_BASE_URL` pointing here. Usage and scenarios are in
 * `src/services/devices/providers/petlibro/README.md`.
 *
 *   npm run fake-cloud:petlibro -w api -- [--port=8125] [--dispense-every=5]
 *     [--offline=<sn>] [--reshape] [--refuse-login]
 */
import { runFakeCloudServer } from '../../../test/helpers/fakeCloud/fakeCloudServer.ts';
import { createPetLibroReplayCloud } from '../../services/devices/providers/petlibro/test/replayCloud.ts';
import { petLibroControls } from '../../services/devices/providers/petlibro/test/replayServer.ts';

await runFakeCloudServer({
  name: 'petlibro-replay',
  defaultPort: 8125,
  create: (timers) => {
    const cloud = createPetLibroReplayCloud();
    return {
      handle: cloud.handle,
      state: cloud.state,
      controls: petLibroControls(cloud, timers),
      devices: [...cloud.serials],
    };
  },
  flags: {
    'dispense-every': {
      type: 'string',
      action: 'dispense-every',
      param: 'minutes',
    },
    offline: { type: 'string', action: 'offline', param: 'sn' },
    reshape: { type: 'boolean', action: 'reshape' },
    'refuse-login': { type: 'boolean', action: 'refuse-login' },
  },
});
