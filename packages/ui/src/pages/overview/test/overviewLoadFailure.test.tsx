import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { act, cleanup, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { createDefaultSettingsResponse, type GetPetResponseDTO } from 'shared';

import apiClient from '@/api/apiClient';
import { PetProvider } from '@/contexts/PetProvider';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';
import Overview from '../Overview.tsx';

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
const COULD_NOT_LOAD = 'Could not load';

/** The addresses the server fails to answer; the rest have nothing in them. */
let failing: RegExp | null = null;
let pets: GetPetResponseDTO[] = [];
const queryClients: QueryClient[] = [];

/* Installed for the life of the process — see LogFoodSheet's test for why a
   restore mid-run lets a late refetch escape to the network. */
apiClient.defaults.adapter = async (config) => {
  const url = config.url ?? '';
  if (failing?.test(url)) throw new AxiosError('Down', undefined, config);
  const answer = () => {
    if (/pets$/.test(url)) return pets;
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
  failing = null;
  pets = [];
  for (const client of queryClients.splice(0)) client.clear();
});

async function openOverview() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, staleTime: Infinity },
    },
  });
  queryClients.push(client);
  client.setQueryData(['settings'], createDefaultSettingsResponse());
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
  return client;
}

describe('Overview', () => {
  it('offers to add a cat when there are none', async () => {
    await openOverview();

    assert.ok(await screen.findByText('No pets found'));
  });

  it('does not call it "no pets" when they could not be read', async () => {
    failing = /pets$/;
    await openOverview();

    assert.ok(await screen.findByText(COULD_NOT_LOAD));
    assert.equal(screen.queryByText('No pets found'), null);
  });

  it('does not call the day quiet when its events could not be read', async () => {
    pets = [MITTENS];
    failing = /events$/;
    await openOverview();

    assert.ok(await screen.findByText(COULD_NOT_LOAD));
    assert.equal(screen.queryByText('No activity recorded today'), null);
  });

  it('says on its card that the weight could not be read', async () => {
    pets = [MITTENS];
    // Without a device list, the page has no reason to hide its cards.
    failing = /weight-trends|devices$/;
    await openOverview();

    assert.ok(await screen.findByText(COULD_NOT_LOAD));
  });

  it('keeps the cats it has when reading them again fails', async () => {
    pets = [MITTENS];
    const client = await openOverview();
    await screen.findByRole('button', { name: /Mittens/ });
    failing = /pets$/;

    await act(async () => {
      await client.refetchQueries({ queryKey: ['pets'] });
      // The query tells the page on the next timer turn.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    assert.ok(screen.getByRole('button', { name: /Mittens/ }));
    assert.equal(screen.queryByText(COULD_NOT_LOAD), null);
  });
});
