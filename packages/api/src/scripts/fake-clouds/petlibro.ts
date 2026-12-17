import type { FakeCloudVendor } from '../../../test/helpers/fakeCloud/fakeCloudServer.ts';
import { createPetLibroReplayCloud } from '../../services/devices/providers/petlibro/test/replayCloud.ts';
import {
  petLibroControls,
  petLibroPanel,
} from '../../services/devices/providers/petlibro/test/replayServer.ts';

/** The PetLibro replay cloud, mounted at `/petlibro`. Scenarios are in `src/services/devices/providers/petlibro/README.md`. */
export const petLibroFake: FakeCloudVendor = {
  slug: 'petlibro',
  create: (timers) => {
    const cloud = createPetLibroReplayCloud();
    return {
      handle: cloud.handle,
      state: cloud.state,
      controls: petLibroControls(cloud, timers),
      panel: petLibroPanel(cloud),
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
};
