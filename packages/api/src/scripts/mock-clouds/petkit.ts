import type { MockCloudVendor } from '../../../test/helpers/mockCloud/mockCloudServer.ts';
import {
  createPetKitMockCloud,
  petKitControls,
  petKitPanel,
} from '../../services/devices/providers/petkit/test/mockCloud.ts';

/** The PetKit mock, mounted at `/petkit`. Scenarios are in `src/services/devices/providers/petkit/README.md`. */
export const petKitMock: MockCloudVendor = {
  slug: 'petkit',
  create: (timers) => {
    const cloud = createPetKitMockCloud();
    return {
      handle: cloud.handle,
      state: cloud.state,
      controls: petKitControls(cloud, timers),
      panel: petKitPanel(cloud),
      devices: cloud.deviceIds.map(String),
    };
  },
  flags: {
    'feed-every': { type: 'string', action: 'feed-every', param: 'minutes' },
    'refuse-login': { type: 'boolean', action: 'refuse-login' },
    reshape: { type: 'boolean', action: 'reshape' },
  },
};
