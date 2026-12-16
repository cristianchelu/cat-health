import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createDefaultSettingsResponse,
  type GetDeviceResponseDTO,
  type GetFoodDTO,
} from 'shared';

import FeederSettingsTab from '../FeederSettingsTab.tsx';
import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { isRecord } from '@/lib/utils';
import { renderWithProviders } from '@/test/render.tsx';

const queryClients: QueryClient[] = [];
const requests: { method?: string; body: unknown }[] = [];

/* Installed for the life of the process — see LogFoodSheet's test for why a
   restore mid-run lets a late refetch escape to the network. */
apiClient.defaults.adapter = async (config) => {
  requests.push({
    method: config.method,
    body:
      typeof config.data === 'string' ? JSON.parse(config.data) : config.data,
  });
  return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
};

afterEach(() => {
  cleanup();
  requests.length = 0;
  for (const client of queryClients.splice(0)) {
    client.clear();
  }
});

let nextId = 1;

function food(
  name: string,
  foodType: GetFoodDTO['food_type'],
  brand = 'Royal Canin',
): GetFoodDTO {
  return {
    id: nextId++,
    name,
    brand,
    food_type: foodType,
    barcode: null,
    moisture_percent: null,
    calories_per_100g: 380,
    nutrients: null,
    serving_size_g: null,
    notes: null,
    created_at: 0,
    updated_at: 0,
  };
}

const DRY = food('Sterilised 37', 'complete_dry');
/* Past the flat-list threshold, so the tab actually opens the ladder. */
const FOODS = [
  DRY,
  food('Fit 32', 'complete_dry'),
  food('Orijen Cat', 'complete_dry', 'Orijen'),
  food('Tuna in Gravy', 'complete_wet'),
  food('Ageing 12+', 'complete_wet'),
  food('Felix Salmon', 'complete_wet', 'Purina'),
  food('Gourmet Gold', 'complete_wet', 'Purina'),
  food('Sheba Poultry', 'complete_wet', 'Sheba'),
  food('Dreamies', 'treat', 'Mars'),
];

/** A two-bowl SureFeed whose left bowl is set to dry and right to wet. */
function feeder(): GetDeviceResponseDTO {
  return {
    id: 7,
    provider_account_id: 1,
    camera_link: null,
    recognition: null,
    live_feed: false,
    provider: 'surepet',
    external_id: 'feeder-7',
    name: 'Kitchen feeder',
    type: 'feeder',
    config: null,
    stored_secrets: [],
    enabled: true,
    account_enabled: true,
    account_health_state: null,
    last_seen: '2026-08-20T10:00:00.000Z',
    status: 'online',
    model: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    state: {
      provider: 'surepet',
      bowl_status: [],
      bowl_type: 4,
      bowl_settings: [{ food_type: 2 }, { food_type: 1 }],
    },
  };
}

/* The provider brings the app's own English copy, so each bowl's button is
   named for its bowl. */
async function renderTab() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, staleTime: Infinity },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  queryClients.push(client);
  client.setQueryData(['foods'], FOODS);
  client.setQueryData(['settings'], createDefaultSettingsResponse());

  return renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <FeederSettingsTab device={feeder()} />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
    { router: { initialEntries: ['/devices/7'] } },
  );
}

const button = (name: RegExp | string) => screen.getByRole('button', { name });

async function linkLeftBowlToSterilised() {
  await userEvent.click(button('Choose a food for Left'));
  await userEvent.click(button(/Dry food/));
  await userEvent.click(button(/Royal Canin/));
  await userEvent.click(button(/Sterilised 37/));
  await waitFor(() => assert.ok(button('Change the food in Left')));
}

describe('FeederSettingsTab', () => {
  it('offers a choice per bowl, each unlinked until a food is chosen', async () => {
    await renderTab();

    assert.ok(button('Choose a food for Left'));
    assert.ok(button('Choose a food for Right'));
    assert.equal(screen.getAllByText('Not linked').length, 2);
  });

  it('names the chosen food in its bowl with its brand, type and density', async () => {
    await renderTab();

    await linkLeftBowlToSterilised();

    assert.ok(screen.getByText(/Sterilised 37/));
    assert.ok(screen.getByText(/Royal Canin/));
    assert.ok(screen.getByText(/\bdry\b/));
    assert.ok(screen.getByText(/3,?800 kcal\/kg/));
    assert.equal(screen.getAllByText('Not linked').length, 1);
    assert.ok(button('Choose a food for Right'));
  });

  it('holds a chosen food in the draft without writing it', async () => {
    await renderTab();

    await linkLeftBowlToSterilised();

    assert.equal(requests.length, 0);
    assert.equal(button('Save').hasAttribute('disabled'), false);
  });

  it('writes the bowl assignments as one device patch on Save', async () => {
    await renderTab();
    await linkLeftBowlToSterilised();

    await userEvent.click(button('Save'));

    await waitFor(() => assert.equal(requests.length, 1));
    const [{ method, body }] = requests;
    assert.equal(method?.toLowerCase(), 'patch');
    assert.ok(isRecord(body));
    assert.deepEqual(body.config, {
      food_compartments: [
        { compartment: '0', food_id: DRY.id },
        { compartment: '1', food_id: null },
      ],
    });
  });

  it('keeps Save inert until something actually changed', async () => {
    await renderTab();

    assert.equal(button('Save').hasAttribute('disabled'), true);
  });

  it('opens every bowl on the whole library, whatever it holds today', async () => {
    /* The left bowl reports dry, but a SureFeed bowl takes either. */
    await renderTab();

    await userEvent.click(button('Choose a food for Left'));

    assert.ok(await screen.findByRole('button', { name: /Wet food/ }));
    assert.ok(button(/Dry food/));
  });
});
