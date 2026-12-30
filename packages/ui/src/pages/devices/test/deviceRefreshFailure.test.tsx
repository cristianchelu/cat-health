import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type * as React from 'react';
import { act, cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { createMemoryRouter, RouterProvider } from 'react-router';
import {
  createDefaultSettingsResponse,
  type GetDeviceResponseDTO,
} from 'shared';

import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import EditDevicePage from '@/pages/settings/EditDevicePage';
import { renderWithProviders } from '@/test/render.tsx';
import DeviceAnnotationPage from '../DeviceAnnotationPage.tsx';
import DeviceDetails from '../DeviceDetails.tsx';

const DEVICE: GetDeviceResponseDTO = {
  id: 1,
  provider_account_id: 1,
  camera_link: null,
  recognition: null,
  live_feed: false,
  provider: 'esphome',
  external_id: 'ext-1',
  name: 'Hall box',
  type: 'litterbox',
  config: { visit_annotation_enabled: true },
  stored_secrets: [],
  enabled: true,
  account_enabled: true,
  account_health_state: null,
  last_seen: null,
  status: 'online',
  model: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};
const LOAD_ERROR = 'Error loading device';

/** The status a read of the device is refused with; null leaves it unanswered. */
let refusal: number | null = null;
const queryClients: QueryClient[] = [];

/* Installed for the life of the process — see LogFoodSheet's test for why a
   restore mid-run lets a late refetch escape to the network. */
apiClient.defaults.adapter = async (config) => {
  if (/devices\/1$/.test(config.url ?? '')) {
    if (refusal === null) throw new AxiosError('Down', undefined, config);
    throw new AxiosError('Refused', undefined, config, null, {
      data: {},
      status: refusal,
      statusText: '',
      headers: {},
      config,
    });
  }
  const data = (config.url ?? '').includes('events')
    ? { data: [], total: 0, limit: 30, offset: 0, hasMore: false }
    : [];
  return { data, status: 200, statusText: 'OK', headers: {}, config };
};

afterEach(() => {
  cleanup();
  refusal = null;
  for (const client of queryClients.splice(0)) client.clear();
});

/** Opens a page on a device already read; `refresh` reads it again and fails. */
async function openPage(page: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, staleTime: Infinity },
    },
  });
  queryClients.push(client);
  client.setQueryData(['settings'], createDefaultSettingsResponse());
  client.setQueryData(['devices'], [DEVICE]);
  client.setQueryData(['device', 1], DEVICE);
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
  return () =>
    act(async () => {
      await client.refetchQueries({ queryKey: ['device', 1], exact: true });
      // The query tells the page on the next timer turn.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
}

describe('a device that could not be read again', () => {
  it('stays on its page, which says so', async () => {
    const refresh = await openPage(<DeviceDetails />);
    await userEvent.click(screen.getByRole('button', { name: 'History' }));
    await screen.findByText('No events found for this device');

    await refresh();

    assert.ok(screen.getByText(LOAD_ERROR));
    assert.ok(screen.getByText('No events found for this device'));
  });

  it('keeps what was typed in its settings', async () => {
    const refresh = await openPage(<EditDevicePage />);
    await userEvent.type(screen.getByDisplayValue('Hall box'), ' two');

    await refresh();

    assert.ok(screen.getByDisplayValue('Hall box two'));
  });

  it('stays open for annotation', async () => {
    const refresh = await openPage(<DeviceAnnotationPage />);

    await refresh();

    assert.ok(screen.getByRole('heading', { name: 'Hall box' }));
  });

  it('gives way to the error once the device is gone', async () => {
    const refresh = await openPage(<DeviceDetails />);
    refusal = 404;

    await refresh();

    assert.ok(screen.getByRole('heading', { name: LOAD_ERROR }));
    assert.equal(screen.queryByRole('button', { name: 'History' }), null);
  });
});
