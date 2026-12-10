import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createDefaultSettingsResponse,
  type GetPetResponseDTO,
  type SettingControl,
} from 'shared';

import { DeviceSettingsSections } from '../DeviceSettingsSections.tsx';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

const queryClients: QueryClient[] = [];

afterEach(() => {
  cleanup();
  for (const client of queryClients.splice(0)) {
    client.clear();
  }
});

const PETS: GetPetResponseDTO[] = [
  {
    id: 1,
    name: 'Jazz',
    breed: '',
    birth_date: null,
    microchip: null,
    sex: 'unknown',
    altered: 'unknown',
    presence: null,
    closed_at: null,
  },
  {
    id: 2,
    name: 'Luna',
    breed: '',
    birth_date: null,
    microchip: null,
    sex: 'unknown',
    altered: 'unknown',
    presence: null,
    closed_at: null,
  },
];

// Jazz is linked to tag 11; tag 99 is the household's test tag, linked to
// nobody; Luna has no tag at all.
const petsSetting: SettingControl = {
  key: 'pets',
  label: { text: 'Pets' },
  type: {
    kind: 'identities',
    options: [
      { id: '11', label: 'Jazzy', pet_id: 1 },
      { id: '99', label: 'Test tag', pet_id: null },
    ],
  },
  value: ['11', '99'],
  placement: 'setting',
  group: 'primary',
};

/* Seeded queries keep the container off the network; the provider brings the
   app's English copy, which is what names each switch after its pet. */
async function renderPets(
  onChange: (key: string, value: unknown) => void = () => {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  queryClients.push(client);
  client.setQueryData(['pets'], PETS);
  client.setQueryData(['settings'], createDefaultSettingsResponse());
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <DeviceSettingsSections
          settings={[petsSetting]}
          draft={{ pets: ['11', '99'] }}
          onChange={onChange}
          invalidKeys={[]}
          disabled={false}
          accountId={5}
        />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
    { router: { initialEntries: ['/devices/14'] } },
  );
}

const switchFor = (name: string) =>
  screen.getByRole<HTMLInputElement>('checkbox', {
    name: `Let ${name} use this device`,
  });

describe('DevicePetsSetting', () => {
  it('draws a linked identity as its pet, switched on, with the tag beside it', async () => {
    await renderPets();

    assert.equal(switchFor('Jazz').checked, true);
    assert.equal(switchFor('Jazz').disabled, false);
    assert.ok(screen.getByText('Jazzy'));
    assert.equal(screen.queryByRole('button', { name: 'About Jazz' }), null);
  });

  it('draws an unlinked identity by its own name, still switchable', async () => {
    await renderPets();

    assert.equal(switchFor('Test tag').checked, true);
    assert.equal(switchFor('Test tag').disabled, false);
  });

  it('locks a pet the device has never seen, switched off', async () => {
    await renderPets();

    assert.equal(switchFor('Luna').checked, false);
    assert.equal(switchFor('Luna').disabled, true);
  });

  it('explains an unlinked tag behind its help glyph, with the way to link it', async () => {
    await renderPets();
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'About Test tag' }));

    const panel = await screen.findByRole('dialog');
    assert.ok(within(panel).getByRole('button', { name: 'Link pets' }));
  });

  it('drafts a flipped switch as the new set of identities', async () => {
    const changes: unknown[] = [];
    await renderPets((key, value) => changes.push([key, value]));

    await userEvent.setup().click(switchFor('Test tag'));

    assert.deepEqual(changes, [['pets', ['11']]]);
  });
});
