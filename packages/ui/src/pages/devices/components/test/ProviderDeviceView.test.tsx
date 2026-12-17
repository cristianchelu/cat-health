import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createDefaultSettingsResponse,
  type DeviceControlsDTO,
  type DeviceSignal,
  type GetDeviceResponseDTO,
} from 'shared';

import { ProviderDeviceView } from '../ProviderDeviceView.tsx';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

const queryClients: QueryClient[] = [];

afterEach(() => {
  cleanup();
  for (const client of queryClients.splice(0)) client.clear();
});

const waterLevel: DeviceSignal = {
  key: 'water_level',
  label_key: 'devices.signals.water_level',
  value: { kind: 'percent', value: 69 },
  display: { kind: 'bar', fill: 0.69 },
  icon: 'water',
  category: 'primary',
};

/** A dual-hopper feeder's food, read per hopper in the split's cells. */
const hoppers: DeviceSignal = {
  key: 'feeder_fill',
  label_key: 'devices.signals.feeder_fill',
  value: { kind: 'none' },
  display: {
    kind: 'split',
    cells: [
      {
        label_key: 'devices.signals.cells.hopper_1',
        value: { kind: 'text', key: 'devices.signals.values.food_sufficient' },
        display: { kind: 'segments', lit: 3, of: 3, weights: [5, 20, 75] },
      },
      {
        label_key: 'devices.signals.cells.hopper_2',
        value: { kind: 'text', key: 'devices.signals.values.food_low' },
        display: { kind: 'segments', lit: 2, of: 3, weights: [5, 20, 75] },
      },
    ],
  },
  icon: 'food',
  category: 'primary',
};

const offline: DeviceSignal = {
  key: 'offline',
  label_key: 'devices.signals.offline',
  value: { kind: 'timestamp', value: '2026-12-16T09:00:00.000Z' },
  display: { kind: 'none' },
  icon: 'alert',
  category: 'primary',
};

function device(
  signals: DeviceSignal[],
  controls?: DeviceControlsDTO,
): GetDeviceResponseDTO {
  return {
    id: 7,
    provider_account_id: 1,
    camera_link: null,
    recognition: null,
    live_feed: false,
    provider: 'petlibro',
    external_id: 'WF0101FAKE000003',
    name: 'Kitchen fountain',
    type: 'water_fountain',
    config: { product_name: 'Dockstream Smart Fountain' },
    stored_secrets: [],
    enabled: true,
    account_enabled: true,
    account_health_state: null,
    last_seen: '2026-12-16T09:00:00.000Z',
    status: 'online',
    model: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    signals,
    ...(controls ? { controls } : {}),
  };
}

/* Readings format through the regional preferences, which read settings from
   the query cache. */
async function renderView(
  signals: DeviceSignal[],
  controls?: DeviceControlsDTO,
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  queryClients.push(client);
  client.setQueryData(['settings'], createDefaultSettingsResponse());
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <ProviderDeviceView device={device(signals, controls)} />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
}

describe('a device no provider draws a view for', () => {
  it('shows each of its readings', async () => {
    await renderView([waterLevel]);

    assert.equal(
      screen.getByRole('group', { name: 'Water' }).textContent,
      'Water69%',
    );
  });

  it('shows each hopper of a split reading on its own', async () => {
    await renderView([hoppers]);

    assert.ok(
      within(screen.getByRole('group', { name: 'Food · Hopper 1' })).getByText(
        'Sufficient',
      ),
    );
    assert.ok(
      within(screen.getByRole('group', { name: 'Food · Hopper 2' })).getByText(
        'Low',
      ),
    );
  });

  it('offers the actions its provider declares', async () => {
    await renderView([waterLevel], {
      settings: [],
      actions: [
        {
          key: 'food_refilled',
          label: { i18n: 'devices.controls.actions.food_refilled' },
          args: {},
          confirm: false,
          available: true,
          group: 'primary',
        },
      ],
      procedures: [],
    });

    assert.ok(screen.getByRole('button', { name: /Food refilled/ }));
  });

  it('says it has no readings when it reports none', async () => {
    await renderView([]);

    assert.ok(screen.getByText('No readings'));
  });

  it('shows no last-known value while the device is offline', async () => {
    await renderView([offline, waterLevel]);

    assert.equal(
      screen.getByRole('group', { name: 'Water' }).textContent,
      'Water—',
    );
  });
});
