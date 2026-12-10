import { EventBus } from '../../src/services/devices/EventBus.ts';
import { DevicePresence } from '../../src/services/devices/DevicePresence.ts';
import { MediaManager } from '../../src/services/media/MediaManager.ts';
import { recordDeviceEvent } from '../../src/services/events/recordDeviceEvent.ts';
import type { AccountDeps } from '../../src/services/devices/types.ts';
import type { TestDbContext } from './testDb.ts';

/** The deps an account manager or device controller gets from the integration manager, on a test DB. */
export function testAccountDeps(
  ctx: TestDbContext,
  overrides: Partial<Pick<AccountDeps, 'health' | 'logger'>> = {},
): AccountDeps {
  const eventBus = new EventBus();
  const db = ctx.db;
  return {
    db,
    eventBus,
    mediaManager: new MediaManager(db),
    directory: {
      instantiateController: async () => undefined,
    },
    accounts: { getAccountManager: () => undefined },
    health: overrides.health ?? { fail: () => {} },
    presence: new DevicePresence({
      db,
      eventBus,
      recordDeviceEvent: (input) => recordDeviceEvent({ db, eventBus }, input),
    }),
    logger: overrides.logger ?? console,
  };
}
