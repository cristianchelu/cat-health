import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type * as React from 'react';
import { cleanup, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { createDefaultSettingsResponse, type ProviderAccountDTO } from 'shared';

import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';
import AddEditFoodPage from '../AddEditFoodPage.tsx';
import AddEditPetPage from '../AddEditPetPage.tsx';
import EditDevicePage from '../EditDevicePage.tsx';
import ProviderWizardPage from '../provider-wizard/ProviderWizardPage.tsx';
import ProviderAccountPage from '../providers/ProviderAccountPage.tsx';

const COULD_NOT_LOAD = 'Could not load';
const NOT_FOUND = 'Not found';

/** The status every read is refused with; null leaves it unanswered. */
let refusal: number | null = null;
const queryClients: QueryClient[] = [];

/* Installed for the life of the process — see LogFoodSheet's test for why a
   restore mid-run lets a late refetch escape to the network. */
apiClient.defaults.adapter = async (config) => {
  if (refusal === null) throw new AxiosError('Down', undefined, config);
  throw new AxiosError('Refused', undefined, config, null, {
    data: {},
    status: refusal,
    statusText: '',
    headers: {},
    config,
  });
};

afterEach(() => {
  cleanup();
  refusal = null;
  for (const client of queryClients.splice(0)) client.clear();
});

async function openPage(
  page: React.ReactElement,
  { account }: { account?: ProviderAccountDTO } = {},
) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, staleTime: Infinity },
    },
  });
  queryClients.push(client);
  client.setQueryData(['settings'], createDefaultSettingsResponse());
  if (account) client.setQueryData(['providerAccount', account.id], account);
  const router = createMemoryRouter([{ path: '/:id', element: page }], {
    initialEntries: ['/1'],
  });
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <RouterProvider router={router} />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
}

const ACCOUNT: ProviderAccountDTO = {
  id: 1,
  provider: 'surepet',
  name: 'Sure Petcare',
  config: {},
  stored_secrets: [],
  enabled: true,
  internal: false,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  health: null,
};

const PAGES = [
  { name: 'a cat', page: <AddEditPetPage /> },
  { name: 'a food', page: <AddEditFoodPage /> },
  { name: 'a device', page: <EditDevicePage /> },
  { name: 'an account', page: <ProviderAccountPage /> },
];

for (const { name, page } of PAGES) {
  describe(`the edit page of ${name}`, () => {
    it('shows no form when the record could not be read', async () => {
      await openPage(page);

      assert.ok(await screen.findByText(COULD_NOT_LOAD));
      assert.equal(screen.queryByRole('textbox'), null);
    });

    it('says when the record is gone', async () => {
      refusal = 404;
      await openPage(page);

      assert.ok(await screen.findByText(NOT_FOUND));
      assert.equal(screen.queryByRole('textbox'), null);
    });
  });
}

describe('the edit page of an account that was read', () => {
  it('shows no form when what its provider can do could not be read', async () => {
    await openPage(<ProviderAccountPage />, { account: ACCOUNT });

    assert.ok(await screen.findByText(COULD_NOT_LOAD));
    assert.equal(screen.queryByRole('textbox'), null);
  });
});

describe('adding a device', () => {
  it('says when the accounts to add it from could not be read', async () => {
    await openPage(<ProviderWizardPage entry="add-device" />);

    assert.ok(await screen.findByText(COULD_NOT_LOAD));
  });
});
