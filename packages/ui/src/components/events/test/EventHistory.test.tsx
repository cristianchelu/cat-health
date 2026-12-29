import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import {
  createDefaultSettingsResponse,
  type EventHistoryLineDTO,
  type GetEventHistoryResponseDTO,
  type GetEventListItemDTO,
} from 'shared';

import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';
import EventDetailsModal from '../EventDetailsModal.tsx';

/* The History page and Restore, reached the way a person does: from the popup's
   menu, over a mock server that holds one event and its history. */

const LUNA = 1;
const JAZZ = 2;
const BOX = 7;
/** The save the server says a change made. */
const SAVE = 31;

const VISIT: GetEventListItemDTO = {
  id: 12,
  parent_event_id: null,
  pet_id: JAZZ,
  caused_by: 'pet',
  attributed_by: 'manual',
  device_id: BOX,
  timestamp: '2026-12-10T08:14:00.000Z',
  timestamp_precision: null,
  recorded_at: '2026-12-10T08:14:00.000Z',
  data: {
    type: 'litterbox_use',
    elimination_type: 'defecation',
    duration: 40,
  },
  human_reviewed: false,
  attention: [],
  note: null,
  note_updated_at: null,
  deleted: false,
};

const LINE: EventHistoryLineDTO = {
  id: 1,
  action: 'answer',
  source: 'server',
  device_id: null,
  model: null,
  created_at: '2026-12-10T08:14:00.000Z',
  said: {},
  was: {},
  unused: [],
  reason: null,
  undone: false,
};

let event = VISIT;
let history: GetEventHistoryResponseDTO;
const steps: { url: string; body: unknown }[] = [];
/** The status the server refuses the next undo with. */
let refusal: number | null = null;
let closed = 0;
const queryClients: QueryClient[] = [];

function answer(url: string): unknown {
  if (url.endsWith('/settings')) return createDefaultSettingsResponse();
  if (url.endsWith('/history')) return history;
  if (/\/events\/\d+$/.test(url)) {
    return { ...event, raw_data: null, children: [] };
  }
  if (url.endsWith('/pets')) {
    return [
      { id: LUNA, name: 'Luna' },
      { id: JAZZ, name: 'Jazz' },
    ];
  }
  if (url.endsWith('/devices')) {
    return [{ id: BOX, name: 'Hall box', type: 'litterbox' }];
  }
  return [];
}

/* Installed for the life of the process — see LogFoodSheet's test for why a
   restore mid-run lets a late refetch escape to the network. */
apiClient.defaults.adapter = async (config) => {
  const url = config.url ?? '';
  let data = answer(url);
  if (config.method === 'patch') {
    event = { ...event, ...JSON.parse(String(config.data)) };
    data = { ...event, raw_data: null, save_id: SAVE };
  }
  if (config.method === 'delete') {
    event = { ...event, deleted: true };
    data = { success: true, save_id: SAVE };
  }
  if (config.method === 'post' && refusal !== null) {
    throw new AxiosError('Refused', undefined, config, null, {
      data: {},
      status: refusal,
      statusText: '',
      headers: {},
      config,
    });
  }
  if (config.method === 'post') {
    steps.push({ url, body: JSON.parse(String(config.data)) });
    event = { ...event, deleted: false };
    data = { event: { ...event, raw_data: null } };
  }
  return { data, status: 200, statusText: 'OK', headers: {}, config };
};

beforeEach(() => {
  event = VISIT;
  history = { lines: [], undo_id: null, redo_id: null };
  steps.length = 0;
  refusal = null;
  closed = 0;
});

afterEach(() => {
  cleanup();
  for (const client of queryClients.splice(0)) client.clear();
});

async function openMenu() {
  const user = userEvent.setup();
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  queryClients.push(client);
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <EventDetailsModal event={event} isOpen onClose={() => (closed += 1)} />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
  await user.click(await screen.findByRole('button', { name: 'More actions' }));
  return { user, menu: screen.getByRole('menu') };
}

async function openHistory(...lines: Partial<EventHistoryLineDTO>[]) {
  history = {
    ...history,
    lines: lines.map((line, i) => ({ ...LINE, id: i + 1, ...line })),
  };
  const { user, menu } = await openMenu();
  await user.click(within(menu).getByRole('menuitem', { name: 'History' }));
  const page = await screen.findByRole('dialog', { name: 'History' });
  await waitFor(() =>
    assert.equal(within(page).getAllByRole('listitem').length, lines.length),
  );
  return {
    user,
    page,
    rows: within(page).getAllByRole('listitem'),
  };
}

const cat = (id: number) => ({ pet_ids: [id], caused_by: 'pet' as const });

describe('an event’s history', () => {
  it('names who said each thing, newest first', async () => {
    const { page } = await openHistory(
      { source: 'device', device_id: BOX, said: { waste_g: 31 } },
      { source: 'server', said: { elimination_type: 'urination' } },
      { source: 'recognizer', said: { who: cat(LUNA) } },
      { source: 'person', action: 'edit', said: { who: cat(JAZZ) } },
    );

    await waitFor(() => {
      const speakers = within(page)
        .getAllByRole('listitem')
        .map(
          (row) =>
            /Hall box|Analysis|Photo recognition|Set by hand/.exec(
              row.textContent ?? '',
            )?.[0],
        );
      assert.deepEqual(speakers, [
        'Set by hand',
        'Photo recognition',
        'Analysis',
        'Hall box',
      ]);
    });
  });

  it('shows an edit with what it replaced', async () => {
    const { rows } = await openHistory({
      source: 'person',
      action: 'edit',
      said: { elimination_type: 'defecation', who: cat(JAZZ) },
      was: { elimination_type: 'urination', who: cat(LUNA) },
    });

    await within(rows[0]!).findByText('Defecation · Jazz');
    within(rows[0]!).getByText('was Urination · Luna');
  });

  it('says when an answer was not used', async () => {
    const { rows } = await openHistory({
      said: { elimination_type: 'urination' },
      unused: ['elimination_type'],
    });

    within(rows[0]!).getByText('Not used');
  });

  it('says why a lookup has no answer', async () => {
    const { rows } = await openHistory({
      source: 'recognizer',
      action: 'failed',
      reason: 'timeout',
    });

    within(rows[0]!).getByText('No answer');
    within(rows[0]!).getByText('Timed out');
  });

  it('offers no undo while no person has saved anything', async () => {
    const { page } = await openHistory({ said: { waste_g: 31 } });

    assert.equal(within(page).queryByRole('button', { name: 'Undo' }), null);
  });

  it('undoes the save the server names', async () => {
    history = { lines: [], undo_id: 5, redo_id: null };
    const { user, page } = await openHistory({
      source: 'person',
      action: 'edit',
      said: { who: cat(JAZZ) },
    });

    assert.ok(
      within(page)
        .getByRole('button', { name: 'Redo' })
        .hasAttribute('disabled'),
    );
    await user.click(within(page).getByRole('button', { name: 'Undo' }));

    await waitFor(() =>
      assert.deepEqual(steps, [
        { url: '/events/12/undo', body: { target_id: 5 } },
      ]),
    );
  });
});

describe('a deleted event', () => {
  beforeEach(() => {
    event = { ...VISIT, deleted: true };
    history = {
      lines: [{ ...LINE, id: 9, source: 'person', action: 'delete' }],
      undo_id: 9,
      redo_id: null,
    };
  });

  it('can be looked at and restored, not edited', async () => {
    const { menu } = await openMenu();

    assert.deepEqual(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
      ['History', 'Restore'],
    );
    assert.equal(screen.queryByText('Add a note'), null);
  });

  it('is an ordinary event again once restored', async () => {
    const { user, menu } = await openMenu();
    assert.ok(screen.getByText('Deleted'));

    await user.click(within(menu).getByRole('menuitem', { name: 'Restore' }));

    await waitFor(() => assert.equal(screen.queryByText('Deleted'), null));
    assert.deepEqual(steps, [
      { url: '/events/12/undo', body: { target_id: 9 } },
    ]);
  });

  it('keeps its last edit when it was already restored elsewhere', async () => {
    const { user, menu } = await openMenu();
    event = { ...VISIT, deleted: false };
    history = {
      lines: [{ ...LINE, id: 9, source: 'person', action: 'edit' }],
      undo_id: 9,
      redo_id: null,
    };

    await user.click(within(menu).getByRole('menuitem', { name: 'Restore' }));

    await waitFor(() => assert.equal(screen.queryByText('Deleted'), null));
    assert.deepEqual(steps, []);
  });

  it('says so when it could not be restored', async () => {
    const { user, menu } = await openMenu();
    refusal = 500;

    await user.click(within(menu).getByRole('menuitem', { name: 'Restore' }));

    assert.ok(await screen.findByText('Could not change the event'));
    assert.ok(screen.getByText('Deleted'));
  });
});

describe('the toast after a change', () => {
  const takesBackTheSave = () =>
    waitFor(() =>
      assert.deepEqual(steps, [
        { url: '/events/12/undo', body: { target_id: SAVE } },
      ]),
    );
  const deleteEvent = async () => {
    const { user, menu } = await openMenu();
    await user.click(
      within(menu).getByRole('menuitem', { name: 'Delete Event' }),
    );
    await screen.findByText('Event deleted');
    return user;
  };
  const undo = () => screen.getByRole('button', { name: 'Undo' });

  it('undoes a delete, which closes the popup without asking', async () => {
    const user = await deleteEvent();
    assert.equal(closed, 1);

    await user.click(undo());

    await takesBackTheSave();
  });

  it('undoes a change of cat', async () => {
    event = {
      ...VISIT,
      attributed_by: 'weight',
      attention: ['pet_unconfirmed'],
    };
    const { user } = await openMenu();
    await user.keyboard('{Escape}');
    await user.click(await screen.findByRole('combobox', { name: 'Cat' }));
    await user.click(screen.getByRole('option', { name: /Luna/ }));
    assert.ok(await screen.findByText('Now Luna'));

    await user.click(undo());

    await takesBackTheSave();
    assert.equal(closed, 0);
  });

  it('says when the event was changed since, and undoes nothing', async () => {
    const user = await deleteEvent();
    refusal = 409;

    await user.click(undo());

    assert.ok(await screen.findByText('Changed since, not undone'));
    assert.equal(screen.queryByRole('button', { name: 'Undo' }), null);
  });
});
