import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import * as React from 'react';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  onlineManager,
  type QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { AxiosError, type AxiosResponse } from 'axios';
import {
  createDefaultSettingsResponse,
  type GetEventListItemDTO,
} from 'shared';

import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { createQueryClient } from '@/lib/queryClient';
import { renderWithProviders } from '@/test/render.tsx';
import EventDetailsModal from '../EventDetailsModal.tsx';

/* A slow server: every write waits until the test answers it, by which time the
   person has moved on. */

const LUNA = 1;
const JAZZ = 2;

const visit = (id: number, petId: number): GetEventListItemDTO => ({
  id,
  parent_event_id: null,
  pet_id: petId,
  caused_by: 'pet',
  attributed_by: 'weight',
  device_id: 7,
  timestamp: `2026-12-10T0${id}:14:00.000Z`,
  timestamp_precision: null,
  recorded_at: null,
  data: { type: 'litterbox_use', elimination_type: 'urination', duration: 40 },
  human_reviewed: false,
  attention: ['pet_unconfirmed'],
  note: null,
  note_updated_at: null,
  deleted: false,
});
const VISITS = [visit(1, LUNA), visit(2, JAZZ)];

interface Write {
  succeed: () => void;
  fail: () => void;
}
const writes: Write[] = [];
const queryClients: QueryClient[] = [];

function answer(url: string): unknown {
  if (url.endsWith('/settings')) return createDefaultSettingsResponse();
  if (url.endsWith('/pets')) {
    return [
      { id: LUNA, name: 'Luna' },
      { id: JAZZ, name: 'Jazz' },
    ];
  }
  const id = Number(/\/events\/(\d+)$/.exec(url)?.[1]);
  const found = VISITS.find((event) => event.id === id);
  return found ? { ...found, raw_data: null, children: [] } : [];
}

/* Installed for the life of the process — see LogFoodSheet's test for why a
   restore mid-run lets a late refetch escape to the network. */
apiClient.defaults.adapter = (config) => {
  const url = config.url ?? '';
  const reply = (data: unknown): AxiosResponse => ({
    data,
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  });
  if (config.method === 'get') return Promise.resolve(reply(answer(url)));
  return new Promise((resolve, reject) => {
    writes.push({
      succeed: () =>
        resolve(
          reply(
            config.method === 'delete'
              ? { success: true, save_id: 31 }
              : { ...VISITS[0], raw_data: null, save_id: 31 },
          ),
        ),
      fail: () => reject(new AxiosError('Down', undefined, config)),
    });
  });
};

afterEach(async () => {
  // A write left without an answer keeps the test process alive.
  await act(async () => writes.forEach(({ fail }) => fail()));
  cleanup();
  writes.length = 0;
  onlineManager.setOnline(true);
  for (const client of queryClients.splice(0)) client.clear();
});

/** The page around the popup, which a person can leave. */
const Page = () => {
  const [index, setIndex] = React.useState(0);
  const [isOpen, setIsOpen] = React.useState(true);
  const [isLeft, setIsLeft] = React.useState(false);
  if (isLeft) return <p>Another page</p>;
  return (
    <>
      <button type="button" onClick={() => setIsLeft(true)}>
        Leave
      </button>
      <EventDetailsModal
        event={isOpen ? VISITS[index] : null}
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        browse={{
          earlier: VISITS[index - 1],
          later: VISITS[index + 1],
          position: { index: index + 1, total: VISITS.length },
          onStep: (step) => setIndex((current) => current + step),
        }}
      />
    </>
  );
};

async function openFirstVisit() {
  const user = userEvent.setup();
  const client = createQueryClient();
  client.setDefaultOptions({
    queries: { retry: false, gcTime: Infinity },
    mutations: { ...client.getDefaultOptions().mutations, gcTime: 0 },
  });
  queryClients.push(client);
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <Page />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
  await screen.findByText('1 / 2');
  return user;
}

const goToSecondVisit = async () => {
  fireEvent.keyDown(window, { key: 'ArrowRight' });
  await screen.findByText('2 / 2');
};

const shown = (name: string) => screen.getByRole('button', { name });

const answerWrite = (index: number, how: keyof Write) =>
  act(async () => writes[index]?.[how]());

describe('an answer that comes late', () => {
  const confirmCat = async () => {
    const before = writes.length;
    fireEvent.click(shown('Looks right'));
    await waitFor(() => assert.equal(writes.length, before + 1));
  };
  const deleteEvent = async (
    user: Awaited<ReturnType<typeof openFirstVisit>>,
  ) => {
    await user.click(shown('More actions'));
    await user.click(
      within(screen.getByRole('menu')).getByRole('menuitem', {
        name: 'Delete Event',
      }),
    );
    await waitFor(() => assert.equal(writes.length, 1));
  };

  it('says a cat was not saved, though another was confirmed since', async () => {
    await openFirstVisit();
    await confirmCat();
    await goToSecondVisit();
    await confirmCat();

    await answerWrite(0, 'fail');

    assert.ok(await screen.findByText('Could not change the event'));
  });

  it('tries a save at once though the browser says it is offline', async () => {
    const user = await openFirstVisit();
    onlineManager.setOnline(false);
    await deleteEvent(user);

    await answerWrite(0, 'fail');

    assert.ok(await screen.findByText('Could not change the event'));
  });

  it('offers to undo a delete from a page the person has left', async () => {
    const user = await openFirstVisit();
    await deleteEvent(user);
    fireEvent.click(screen.getByText('Leave'));

    await answerWrite(0, 'succeed');

    assert.ok(screen.getByText('Another page'));
    assert.ok(await screen.findByText('Event deleted'));
    assert.ok(screen.getByRole('button', { name: 'Undo' }));
  });

  it('leaves the next event open when the one before it is deleted', async () => {
    const user = await openFirstVisit();
    await deleteEvent(user);
    await goToSecondVisit();

    await answerWrite(0, 'succeed');

    assert.ok(await screen.findByText('Event deleted'));
    assert.ok(screen.getByRole('dialog'));
    assert.ok(screen.getByText('2 / 2'));
  });
});
