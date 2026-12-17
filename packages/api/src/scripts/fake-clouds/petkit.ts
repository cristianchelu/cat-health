import type { FakeCloudVendor } from '../../../test/helpers/fakeCloud/fakeCloudServer.ts';
import {
  createPetKitFakeCloud,
  petKitControls,
  petKitPanel,
} from '../../services/devices/providers/petkit/test/fakeCloud.ts';

/** The PetKit fake, mounted at `/petkit`. Scenarios are in `src/services/devices/providers/petkit/README.md`. */
export const petKitFake: FakeCloudVendor = {
  slug: 'petkit',
  create: (timers) => {
    const cloud = createPetKitFakeCloud();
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
