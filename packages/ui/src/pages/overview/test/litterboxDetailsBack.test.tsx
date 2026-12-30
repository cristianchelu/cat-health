import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import {
  createDefaultSettingsResponse,
  type GetPetResponseDTO,
  type LitterboxTrendsResponseDTO,
} from 'shared';

import LitterboxDetails from '../LitterboxDetails.tsx';
import apiClient from '@/api/apiClient';
import { PetContext } from '@/contexts/PetContext';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

const NO_VISITS: LitterboxTrendsResponseDTO = {
  days: [],
  lastPee: null,
  lastPoop: null,
};

/* Installed for the life of the process, so no request reaches the network. */
apiClient.defaults.adapter = async (config) => ({
  data: NO_VISITS,
  status: 200,
  statusText: 'OK',
  headers: {},
  config,
});

const queryClients: QueryClient[] = [];

afterEach(() => {
  cleanup();
  for (const client of queryClients.splice(0)) {
    client.clear();
  }
});

const LUNA: GetPetResponseDTO = {
  id: 1,
  name: 'Luna',
  breed: 'Ragdoll',
  birth_date: null,
  microchip: null,
  sex: 'unknown',
  altered: 'unknown',
  presence: null,
  closed_at: null,
};

/** Sibling routes stand in for where back can land; one history entry is a cold start. */
async function renderColdStart() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  queryClients.push(client);
  client.setQueryData(['settings'], createDefaultSettingsResponse());

  const router = createMemoryRouter(
    [
      { path: '/litterbox', element: <LitterboxDetails /> },
      { path: '/', element: <h2>overview index</h2> },
      { path: '*', element: <h2>no such route</h2> },
    ],
    { initialEntries: ['/litterbox'] },
  );

  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <PetContext.Provider
          value={{
            selectedPet: LUNA,
            setSelectedPet: () => {},
            pets: [LUNA],
            allPets: [LUNA],
            isLoading: false,
            isLoadingError: false,
          }}
        >
          <RouterProvider router={router} />
        </PetContext.Provider>
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
}

describe('LitterboxDetails back navigation', () => {
  it('returns to the overview index on a cold start', async () => {
    await renderColdStart();

    const [back] = screen.getAllByRole('button', { name: 'Overview' });
    assert.ok(back);
    await userEvent.click(back);

    assert.ok(screen.getByText('overview index'));
    assert.equal(screen.queryByText('no such route'), null);
  });
});
