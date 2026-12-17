import type { MockCloudVendor } from '../../../test/helpers/mockCloud/mockCloudServer.ts';
import { createPetLibroMockCloud } from '../../services/devices/providers/petlibro/test/mockCloud.ts';
import {
  petLibroControls,
  petLibroPanel,
} from '../../services/devices/providers/petlibro/test/mockCloud.ts';

/** The PetLibro mock cloud, mounted at `/petlibro`. Scenarios are in `src/services/devices/providers/petlibro/README.md`. */
export const petLibroMock: MockCloudVendor = {
  slug: 'petlibro',
  create: (timers) => {
    const cloud = createPetLibroMockCloud();
    return {
      handle: cloud.handle,
      state: cloud.state,
      controls: petLibroControls(cloud, timers),
      panel: petLibroPanel(cloud),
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
