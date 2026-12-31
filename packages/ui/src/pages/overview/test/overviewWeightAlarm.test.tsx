import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { subDays } from 'date-fns';
import { createMemoryRouter, RouterProvider } from 'react-router';
import {
  createDefaultSettingsResponse,
  type GetEventListItemDTO,
  type GetPetResponseDTO,
  type WeightTrendsResponseDTO,
} from 'shared';

import apiClient from '@/api/apiClient';
import { PetProvider } from '@/contexts/PetProvider';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { formatCalendarDate } from '@/lib/utils';
import { renderWithProviders } from '@/test/render.tsx';
import Overview from '../Overview.tsx';

const TIMEZONE = 'UTC';
const YESTERDAY = subDays(new Date(), 1);
const MITTENS: GetPetResponseDTO = {
  id: 1,
  name: 'Mittens',
  breed: 'Domestic shorthair',
  birth_date: null,
  microchip: null,
  sex: 'female',
  altered: 'altered',
  presence: { state: 'home' },
  closed_at: null,
};
const WEIGH_IN: GetEventListItemDTO = {
  id: 77,
  parent_event_id: null,
  pet_id: MITTENS.id,
  caused_by: 'pet',
  attributed_by: 'manual',
  device_id: null,
  timestamp: YESTERDAY.toISOString(),
  timestamp_precision: null,
  recorded_at: null,
  note: 'Weighed on the kitchen scale',
  note_updated_at: null,
  data: { type: 'weight_measurement', weight: 4200 },
  attention: [],
  human_reviewed: true,
  deleted: false,
};

const pointAt = (at: Date, weight: number) => ({
  date: formatCalendarDate(at, TIMEZONE),
  weight,
  timestamp: at.toISOString(),
  tracked: true,
});
const TRENDS: WeightTrendsResponseDTO = {
  points: [pointAt(subDays(YESTERDAY, 1), 4600), pointAt(YESTERDAY, 4200)],
  untrackedIntervals: [],
  untrackedDayIntervals: [],
  rangeStart: subDays(new Date(), 15).toISOString(),
  rangeEnd: new Date().toISOString(),
  todayTracked: true,
  targetWeight: null,
  suddenChange: {
    eventId: WEIGH_IN.id,
    referenceWeight: 4600,
    since: subDays(YESTERDAY, 1).toISOString(),
  },
};

/** Without a device list, the page has no reason to hide its cards. */
const NO_DEVICES = /devices$/;
/** The addresses the server fails to answer. */
let failing = [NO_DEVICES];
const queryClients: QueryClient[] = [];

/* Installed for the life of the process — see LogFoodSheet's test for why a
   restore mid-run lets a late refetch escape to the network. */
apiClient.defaults.adapter = async (config) => {
  const url = config.url ?? '';
  if (failing.some((address) => address.test(url)))
    throw new AxiosError('Down', undefined, config);
  const answer = () => {
    if (/pets$/.test(url)) return [MITTENS];
    if (/weight-trends/.test(url)) return TRENDS;
    if (/events\/77$/.test(url)) return WEIGH_IN;
    if (/events$/.test(url)) {
      return { data: [], total: 0, limit: 30, offset: 0, hasMore: false };
    }
    return [];
  };
  return {
    data: answer(),
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  };
};

afterEach(() => {
  cleanup();
  failing = [NO_DEVICES];
  for (const client of queryClients.splice(0)) client.clear();
});

async function pressAlarm() {
  const client = new QueryClient({
    defaultOptions: {
      // Retries like the app does, so an answer that waits for them comes too late.
      queries: { retry: 3, gcTime: Infinity, staleTime: Infinity },
    },
  });
  queryClients.push(client);
  client.setQueryData(['settings'], {
    ...createDefaultSettingsResponse(),
    timezone: TIMEZONE,
  });
  const router = createMemoryRouter([{ path: '/', element: <Overview /> }]);
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <PetProvider>
        <RegionalPreferencesProvider>
          <RouterProvider router={router} />
        </RegionalPreferencesProvider>
      </PetProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: /400 g lost/ }));
}

describe('The sudden weight change on the Overview', () => {
  it("opens the weigh-in, though it is not on the list's day", async () => {
    await pressAlarm();

    const popup = await screen.findByRole('dialog');
    assert.ok(await within(popup).findByText(/kitchen scale/));
  });

  it('says at once when the weigh-in could not be read', async () => {
    failing = [NO_DEVICES, /events\/77$/];
    await pressAlarm();

    assert.ok(await screen.findByText('Could not load'));
    assert.equal(screen.queryByRole('dialog'), null);
  });
});
