import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { createMemoryRouter, Link, Outlet, RouterProvider } from 'react-router';
import { createDefaultSettingsResponse, type GetPetResponseDTO } from 'shared';

import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';
import AddEditPetPage from '../AddEditPetPage.tsx';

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

let isServerDown = false;
const queryClients: QueryClient[] = [];

/* Installed for the life of the process — see LogFoodSheet's test for why a
   restore mid-run lets a late refetch escape to the network. */
apiClient.defaults.adapter = async (config) => {
  if (isServerDown) throw new AxiosError('Down', undefined, config);
  const data = config.method === 'delete' ? { success: true } : [];
  return { data, status: 200, statusText: 'OK', headers: {}, config };
};

afterEach(() => {
  cleanup();
  isServerDown = false;
  for (const client of queryClients.splice(0)) client.clear();
});

async function deleteMittens({ typing = '' } = {}) {
  const user = userEvent.setup();
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, staleTime: Infinity },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  queryClients.push(client);
  client.setQueryData(['settings'], createDefaultSettingsResponse());
  client.setQueryData(['pet', 1], MITTENS);
  const router = createMemoryRouter(
    [
      {
        element: (
          <>
            <Link to="/settings">Leave</Link>
            <Outlet />
          </>
        ),
        children: [
          { path: '/settings/pets/:id', element: <AddEditPetPage /> },
          { path: '/settings', element: <p>All settings</p> },
        ],
      },
    ],
    { initialEntries: ['/settings/pets/1'] },
  );
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <RouterProvider router={router} />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
  if (typing) await user.type(screen.getByLabelText(/^Breed/), typing);
  await user.click(screen.getByRole('button', { name: 'Delete…' }));
  await user.click(screen.getByRole('button', { name: 'Delete forever' }));
  return user;
}

describe('deleting a cat', () => {
  it('leaves without asking about the edits that went with it', async () => {
    await deleteMittens({ typing: ' mix' });

    assert.ok(await screen.findByText('All settings'));
  });

  it('says when it failed, and still guards the edits', async () => {
    isServerDown = true;
    const user = await deleteMittens({ typing: ' mix' });
    assert.ok(await screen.findByText('Could not delete Mittens'));

    await user.click(screen.getByRole('link', { name: 'Leave' }));

    assert.ok(await screen.findByText('Discard unsaved changes?'));
  });
});
