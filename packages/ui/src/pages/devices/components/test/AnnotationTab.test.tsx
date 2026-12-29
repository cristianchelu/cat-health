import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import {
  createDefaultSettingsResponse,
  type GetEventListItemDTO,
  type GetPetResponseDTO,
  type LitterboxUseEliminationType,
} from 'shared';

import AnnotationTab from '../AnnotationTab.tsx';
import apiClient from '@/api/apiClient';
import { getBooleanValue, getNumberValue, isRecord } from '@/lib/utils';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { renderWithProviders } from '@/test/render.tsx';

/* The review queue: which visits are listed, how they are narrowed, and what
   the URL remembers about that. */

const queryClients: QueryClient[] = [];
const requests: { url?: string; params: EventsParams }[] = [];

/* Installed for the life of the process — see LogFoodSheet's test for why a
   restore mid-run lets a late refetch escape to the network. */
apiClient.defaults.adapter = async (config) => {
  const params = eventsParams(config.params);
  requests.push({ url: config.url, params });
  const url = config.url ?? '';
  /* Answered by route, not seeded: the tab refetches the page whenever the
     reviewed filter changes, and a seeded cache would not see that happen. */
  const data = url.includes('/pets')
    ? PETS
    : url.includes('/settings')
      ? createDefaultSettingsResponse()
      : url.endsWith('/media')
        ? []
        : url.endsWith(`/events/${DELETED.id}`)
          ? { ...DELETED, raw_data: null, children: [] }
          : pageFor(params);
  return { data, status: 200, statusText: 'OK', headers: {}, config };
};

afterEach(() => {
  cleanup();
  requests.length = 0;
  for (const client of queryClients.splice(0)) {
    client.clear();
  }
});

interface EventsParams {
  offset?: number;
  human_reviewed?: boolean;
}

/** The parts of a list query the mock server honours. */
function eventsParams(params: unknown): EventsParams {
  if (!isRecord(params)) return {};
  return {
    offset: getNumberValue(params, 'offset'),
    human_reviewed: getBooleanValue(params, 'human_reviewed'),
  };
}

const PETS: GetPetResponseDTO[] = [
  {
    id: 1,
    name: 'Luna',
    breed: 'Ragdoll',
    birth_date: null,
    microchip: null,
    sex: 'unknown',
    altered: 'unknown',
    presence: null,
    closed_at: null,
  },
];

function visit(
  id: number,
  overrides: {
    reviewed?: boolean;
    eliminationType?: LitterboxUseEliminationType;
    petId?: number | null;
    hour?: number;
  } = {},
): GetEventListItemDTO {
  const {
    reviewed = false,
    eliminationType = 'urination',
    petId = 1,
    hour = 9,
  } = overrides;
  return {
    id,
    parent_event_id: null,
    note: null,
    note_updated_at: null,
    pet_id: petId,
    caused_by: petId == null ? 'unknown' : 'pet',
    attributed_by: petId == null ? null : 'weight',
    device_id: 7,
    timestamp: `2026-08-20T0${hour}:00:00.000Z`,
    timestamp_precision: null,
    recorded_at: null,
    data: {
      type: 'litterbox_use',
      elimination_type: eliminationType,
      elimination_weight: 30,
      duration: 40,
    },
    human_reviewed: reviewed,
    deleted: false,
    attention: [],
  };
}

const REVIEWED = visit(101, { reviewed: true, hour: 8 });
const UNREVIEWED = visit(102, { eliminationType: 'defecation', hour: 9 });
const DELETED: GetEventListItemDTO = { ...visit(104), deleted: true };
/* Something that is not a visit at all — the tab lists litterbox use only. */
const MAINTENANCE: GetEventListItemDTO = {
  id: 103,
  parent_event_id: null,
  note: null,
  note_updated_at: null,
  pet_id: null,
  caused_by: 'human',
  attributed_by: 'manual',
  device_id: 7,
  timestamp: '2026-08-20T10:00:00.000Z',
  timestamp_precision: null,
  recorded_at: null,
  data: { type: 'litterbox_maintenance', maintenance_type: 'scoop' },
  human_reviewed: true,
  deleted: false,
  attention: [],
};

const ALL = [REVIEWED, UNREVIEWED, MAINTENANCE];

/** The server's answer, honouring the filter and offset the tab asked for. */
function pageFor(params: EventsParams = {}) {
  const filtered =
    params.human_reviewed === undefined
      ? ALL
      : ALL.filter((e) => e.human_reviewed === params.human_reviewed);
  const offset = params.offset ?? 0;
  return {
    data: offset > 0 ? [] : filtered,
    total: filtered.length,
    limit: 200,
    offset,
    hasMore: false,
  };
}

async function renderTab(initialEntry = '/devices/7?tab=annotation') {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  queryClients.push(client);
  client.setQueryData(['pets'], PETS);
  client.setQueryData(['settings'], createDefaultSettingsResponse());

  /* A data router, not `MemoryRouter`: the tab blocks navigation away from an
     unsaved visit, and `useBlocker` only exists on one. */
  const router = createMemoryRouter(
    [{ path: '/devices/:id', element: <AnnotationTab deviceId={7} /> }],
    { initialEntries: [initialEntry] },
  );

  const view = await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );

  await waitFor(() => assert.ok(rows().length > 0));
  return view;
}

/* Scoped to the list: the two filter `<select>`s own options of their own. */
function rows() {
  const list = screen.queryByRole('listbox');
  return list ? within(list).queryAllByRole('option') : [];
}

/* Neither filter is named; each is identified by what it offers, which is what
   survives the move onto `Select`. */
function selectOffering(option: string): HTMLSelectElement {
  const found = screen
    .getAllByRole('combobox')
    .find((el) => within(el).queryByRole('option', { name: option }));
  assert.ok(
    found instanceof window.HTMLSelectElement,
    `no select offers "${option}"`,
  );
  return found;
}

describe('AnnotationTab', () => {
  it('lists litterbox visits only, newest state and all', async () => {
    await renderTab();

    /* The maintenance event came back on the same page and is not a visit. */
    assert.equal(rows().length, 2);
    /* The count above the list is the server's total for the page query, not
       the number of rows drawn. */
    assert.ok(screen.getByText('3 events'));
  });

  it('says how each visit was left, and who it was attributed to', async () => {
    await renderTab();

    const reviewed = rows().find((r) =>
      within(r).queryByLabelText('Session annotated'),
    );
    assert.ok(reviewed, 'the reviewed visit is marked as reviewed');
    assert.match(reviewed.textContent ?? '', /Luna/);

    const untouched = rows().find((r) =>
      within(r).queryByLabelText('Not annotated'),
    );
    assert.ok(untouched, 'the unreviewed visit is marked as untouched');
    assert.match(untouched.textContent ?? '', /Defecation/);
  });

  it('narrows to what still needs a human, and asks the server for it', async () => {
    const user = userEvent.setup();
    await renderTab();

    await user.selectOptions(selectOffering('Unreviewed only'), 'unreviewed');

    await waitFor(() => assert.equal(rows().length, 1));
    assert.match(rows()[0].textContent ?? '', /Defecation/);
    await waitFor(() =>
      assert.ok(requests.some((r) => r.params.human_reviewed === false)),
    );
  });

  it('narrows by elimination type without refetching', async () => {
    const user = userEvent.setup();
    await renderTab();
    const before = requests.length;

    await user.selectOptions(selectOffering('Urination'), 'urination');

    await waitFor(() => assert.equal(rows().length, 1));
    assert.equal(requests.length, before);
  });

  it('remembers the filters and the selection in the URL', async () => {
    /* The point of putting them there: a reviewer can link someone straight to
       the visit they are arguing about. */
    await renderTab('/devices/7?tab=annotation&elim=defecation');

    assert.equal(rows().length, 1);
    assert.match(rows()[0].textContent ?? '', /Defecation/);
  });

  it('drops a filter value it does not understand rather than showing nothing', async () => {
    await renderTab('/devices/7?tab=annotation&elim=sideways');

    assert.equal(rows().length, 2);
  });

  it('waits for a selection before it shows the workspace', async () => {
    await renderTab();

    assert.ok(
      screen.getByText('Select an event from the list to annotate it.'),
    );
  });

  it('does not open a deleted visit for editing', async () => {
    await renderTab('/devices/7?tab=annotation&event=104');

    await screen.findByText('Select an event from the list to annotate it.');
    assert.equal(screen.queryByRole('button', { name: 'Save Changes' }), null);
  });

  it('offers stepping through the visits, but only from one', async () => {
    const user = userEvent.setup();
    await renderTab();

    /* Nothing is selected yet, so there is nowhere to step from. */
    assert.equal(
      screen.getByRole('button', { name: 'Prev' }).hasAttribute('disabled'),
      true,
    );
    assert.equal(
      screen.getByRole('button', { name: 'Next' }).hasAttribute('disabled'),
      true,
    );

    await user.click(rows()[0]);

    await waitFor(() =>
      assert.equal(rows()[0].getAttribute('aria-selected'), 'true'),
    );
    assert.equal(
      screen.getByRole('button', { name: 'Next' }).hasAttribute('disabled'),
      false,
    );
  });
});
