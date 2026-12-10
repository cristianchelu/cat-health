import { mock } from 'node:test';

import { EventBus } from '../../src/services/devices/EventBus.ts';
import { DevicePresence } from '../../src/services/devices/DevicePresence.ts';
import { MediaManager } from '../../src/services/media/MediaManager.ts';
import { recordDeviceEvent } from '../../src/services/events/recordDeviceEvent.ts';
import {
  SUREPET_API_BASE,
  SUREPET_LOGIN_URL,
  SUREPET_ME_START_URL,
} from '../../src/services/devices/providers/surepet/constants.ts';
import type { SurePetTimelineEntry } from '../../src/services/devices/providers/surepet/types.ts';
import type { AccountDeps } from '../../src/services/devices/types.ts';
import type { TestDbContext } from './testDb.ts';

/** Long enough and printable, so `tokenSeemsValid()` accepts it. */
export const SUREPET_STORED_TOKEN = `stored.${'x'.repeat(340)}`;
export const SUREPET_HOUSEHOLD_ID = 42;

/**
 * `up` answers every read; `down` fails at the socket; `refuses-feeder`
 * answers the household but 404s every device; `refuses-login` answers 401 to
 * everything, which is a revoked token followed by a rejected password;
 * `reshaped-feeder` renames the device detail's `product_id`;
 * `reshaped-timeline` answers the timeline with an object where its list was.
 */
export type SurePetCloudMode =
  | 'up'
  | 'down'
  | 'refuses-feeder'
  | 'refuses-login'
  | 'reshaped-feeder'
  | 'reshaped-timeline';

export interface FakeSurePetCloud {
  mode: SurePetCloudMode;
  /** Served newest first and paged by `since_id` / `before_id`, as the cloud does. */
  timeline: SurePetTimelineEntry[];
  readonly requests: string[];
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

function timelinePage(
  entries: SurePetTimelineEntry[],
  params: URLSearchParams,
): SurePetTimelineEntry[] {
  const sinceId = params.get('since_id');
  const beforeId = params.get('before_id');
  return entries
    .filter((entry) => sinceId == null || (entry.id ?? 0) > Number(sinceId))
    .filter((entry) => beforeId == null || (entry.id ?? 0) < Number(beforeId))
    .sort((a, b) => (b.id ?? 0) - (a.id ?? 0));
}

/** Replaces global `fetch` with the SurePet cloud; undone by `mock.restoreAll()`. */
export function mockSurePetCloud(
  initial: Partial<Pick<FakeSurePetCloud, 'mode' | 'timeline'>> = {},
): FakeSurePetCloud {
  const cloud: FakeSurePetCloud = {
    mode: initial.mode ?? 'up',
    timeline: initial.timeline ?? [],
    requests: [],
  };

  mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = new URL(String(input));
    cloud.requests.push(url.href);

    if (cloud.mode === 'down') {
      throw new TypeError('fetch failed', {
        cause: new Error('getaddrinfo EAI_AGAIN'),
      });
    }
    if (cloud.mode === 'refuses-login') return json({}, 401);

    if (url.href === SUREPET_LOGIN_URL) {
      return json({ data: { token: SUREPET_STORED_TOKEN } });
    }
    if (url.href === SUREPET_ME_START_URL) {
      return json({ data: { households: [{ id: SUREPET_HOUSEHOLD_ID }] } });
    }
    if (url.href.startsWith(`${SUREPET_API_BASE}/pet?`)) {
      return json({ data: [] });
    }
    if (url.href.startsWith(`${SUREPET_API_BASE}/timeline/household/`)) {
      if (cloud.mode === 'reshaped-timeline') {
        return json({ data: { entries: cloud.timeline } });
      }
      return json({ data: timelinePage(cloud.timeline, url.searchParams) });
    }
    const device = /\/device\/(\d+)(\/tag)?$/.exec(url.pathname);
    if (device) {
      if (cloud.mode === 'refuses-feeder') return json({}, 404);
      if (device[2]) return json({ data: [] });
      if (cloud.mode === 'reshaped-feeder') {
        return json({ data: { id: Number(device[1]), product: { id: 4 } } });
      }
      return json({
        data: {
          id: Number(device[1]),
          product_id: 4,
          status: { online: true },
        },
      });
    }
    return json({}, 404);
  });

  return cloud;
}

/** The deps a `SurePetAccountManager` gets from the integration manager, on a test DB. */
export function surePetAccountDeps(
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
