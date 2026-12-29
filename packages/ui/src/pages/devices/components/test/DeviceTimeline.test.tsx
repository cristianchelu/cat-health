import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { subDays } from 'date-fns';
import {
  createDefaultSettingsResponse,
  type EventDataDTO,
  type GetEventListItemDTO,
} from 'shared';

import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { isRecord } from '@/lib/utils';
import { renderWithProviders } from '@/test/render.tsx';
import { DeviceTimeline } from '../DeviceTimeline.tsx';

/* The list, its filter and the popup's neighbours together, over a mock server
   that applies the query the way `GET /events` documents it. */

const queryClients: QueryClient[] = [];
let stored: GetEventListItemDTO[] = [];

function listEvents(params: Record<string, unknown>): GetEventListItemDTO[] {
  const { startTime, endTime, eventType, order, limit } = params;
  const newestFirst = stored
    .filter(
      (e) =>
        (typeof startTime !== 'string' || e.timestamp >= startTime) &&
        (typeof endTime !== 'string' || e.timestamp <= endTime) &&
        (eventType === undefined || e.data.type === eventType) &&
        (params.needs_attention !== true || e.attention.length > 0) &&
        e.deleted === (params.deleted === true),
    )
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const ordered = order === 'asc' ? newestFirst.reverse() : newestFirst;
  return ordered.slice(0, typeof limit === 'number' ? limit : 100);
}

function answer(url: string, params: unknown): unknown {
  if (url.endsWith('/settings')) return createDefaultSettingsResponse();
  if (url.endsWith('/events/first')) {
    const found = listEvents({ ...(isRecord(params) && params), limit: 1 });
    return { timestamp: found[0]?.timestamp ?? null };
  }
  if (!url.endsWith('/events') && !/\/events\/\d+$/.test(url)) return [];
  const detail = /\/events\/(\d+)$/.exec(url);
  if (detail) {
    const event = stored.find((e) => e.id === Number(detail[1]));
    return { ...event, raw_data: null, children: [] };
  }
  const data = listEvents(isRecord(params) ? params : {});
  return { data, total: data.length, limit: 100, offset: 0 };
}

/* Installed for the life of the process — see LogFoodSheet's test for why a
   restore mid-run lets a late refetch escape to the network. */
apiClient.defaults.adapter = async (config) => ({
  data: answer(config.url ?? '', config.params),
  status: 200,
  statusText: 'OK',
  headers: {},
  config,
});

afterEach(() => {
  cleanup();
  for (const client of queryClients.splice(0)) client.clear();
});

const VISIT: EventDataDTO = {
  type: 'litterbox_use',
  elimination_type: 'urination',
  duration: 40,
};
const SCOOP: EventDataDTO = {
  type: 'litterbox_maintenance',
  maintenance_type: 'scoop',
};

interface Seed {
  daysAgo: number;
  /** Told apart in the popup by its note. */
  note: string;
  data?: EventDataDTO;
  needsAttention?: boolean;
  deleted?: boolean;
}

function store(...seeds: Seed[]) {
  stored = seeds.map(
    (
      { daysAgo, note, data = VISIT, needsAttention = false, deleted = false },
      i,
    ) => ({
      id: i + 1,
      parent_event_id: null,
      pet_id: null,
      caused_by: 'unknown',
      attributed_by: null,
      device_id: 7,
      timestamp: subDays(new Date(), daysAgo).toISOString(),
      timestamp_precision: null,
      recorded_at: null,
      data,
      human_reviewed: !needsAttention,
      attention: needsAttention ? ['pet_unknown'] : [],
      note,
      note_updated_at: null,
      deleted,
    }),
  );
}

async function renderTimeline(type: 'litterbox' | 'water_fountain') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  queryClients.push(client);
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <DeviceTimeline device={{ id: 7, type }} />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
}

type User = ReturnType<typeof userEvent.setup>;

const row = (text: RegExp) => screen.findByText(text, { selector: 'li *' });
const earlier = () => screen.getByRole('button', { name: 'Earlier event' });
const isDisabled = (el: HTMLElement) => el.hasAttribute('disabled');

/** The note on the page in front; the neighbours waiting beside it are hidden. */
async function assertShows(note: string) {
  await waitFor(() =>
    assert.ok(
      screen
        .getAllByText(note)
        .some((el) => el.closest('[role="dialog"] [aria-hidden]') === null),
    ),
  );
}

async function stepEarlier(user: User) {
  await waitFor(() => assert.equal(isDisabled(earlier()), false));
  await user.click(earlier());
}

async function openFilter(user: User) {
  await user.click(screen.getByRole('button', { name: 'Filter' }));
  return screen.findByRole('dialog', { name: 'Filter' });
}

describe('DeviceTimeline', () => {
  it('goes from one event to the next across days with nothing in them', async () => {
    const user = userEvent.setup();
    store(
      { daysAgo: 0, note: 'today' },
      { daysAgo: 4, note: 'four days back' },
      { daysAgo: 60, note: 'two months back' },
    );
    await renderTimeline('litterbox');
    await user.click(await row(/Urination/));
    await assertShows('today');

    await stepEarlier(user);
    await assertShows('four days back');
    await stepEarlier(user);
    await assertShows('two months back');
    await waitFor(() => assert.equal(isDisabled(earlier()), true));
  });

  it('answers to the arrow keys', async () => {
    const user = userEvent.setup();
    store({ daysAgo: 0, note: 'today' }, { daysAgo: 1, note: 'yesterday' });
    await renderTimeline('litterbox');
    await user.click(await row(/Urination/));
    await waitFor(() => assert.equal(isDisabled(earlier()), false));

    await user.keyboard('{ArrowLeft}');
    await assertShows('yesterday');
    await user.keyboard('{ArrowRight}');
    await assertShows('today');
  });

  it('skips what the filter leaves out', async () => {
    const user = userEvent.setup();
    store(
      { daysAgo: 0, note: 'open today', needsAttention: true },
      { daysAgo: 1, note: 'settled' },
      { daysAgo: 2, note: 'open before', needsAttention: true },
    );
    await renderTimeline('litterbox');
    const filter = await openFilter(user);
    await user.click(
      within(filter).getByRole('switch', { name: 'Needs attention' }),
    );
    await user.keyboard('{Escape}');
    await user.click(await row(/Urination/));

    await stepEarlier(user);
    await assertShows('open before');
  });

  it('shows the deleted events in place of the others', async () => {
    const user = userEvent.setup();
    store(
      { daysAgo: 0, note: 'kept' },
      { daysAgo: 0, note: 'deleted', data: SCOOP, deleted: true },
    );
    await renderTimeline('litterbox');
    await row(/Urination/);

    const filter = await openFilter(user);
    await user.click(within(filter).getByRole('switch', { name: 'Deleted' }));
    await user.keyboard('{Escape}');

    await row(/Scoop/);
    assert.equal(screen.queryByText(/Urination/), null);
  });

  it('says when nothing was deleted that day', async () => {
    const user = userEvent.setup();
    store({ daysAgo: 0, note: 'kept' });
    await renderTimeline('litterbox');

    const filter = await openFilter(user);
    await user.click(within(filter).getByRole('switch', { name: 'Deleted' }));

    await screen.findByText('Nothing deleted');
  });

  it('narrows the day to one kind of event', async () => {
    const user = userEvent.setup();
    store(
      { daysAgo: 0, note: 'visit' },
      { daysAgo: 0, note: 'scoop', data: SCOOP },
    );
    await renderTimeline('litterbox');
    await row(/Scoop/);

    const filter = await openFilter(user);
    await user.click(
      within(filter).getByRole('radio', { name: 'Litterbox visit' }),
    );
    await user.keyboard('{Escape}');

    await row(/Urination/);
    assert.equal(screen.queryByText(/Scoop/), null);
  });

  it('offers no kinds where the device records only one', async () => {
    const user = userEvent.setup();
    store();
    await renderTimeline('water_fountain');

    const filter = await openFilter(user);

    assert.ok(within(filter).getByRole('switch', { name: 'Needs attention' }));
    assert.equal(within(filter).queryByRole('radio'), null);
  });
});
