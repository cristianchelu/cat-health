import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import {
  PET_AVATAR_MAX_BYTES,
  createDefaultSettingsResponse,
  type GetPetResponseDTO,
} from 'shared';

import PetForm, { type PetFormSubmit } from '../PetForm.tsx';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

const MITTENS: GetPetResponseDTO = {
  id: 1,
  name: 'Mittens',
  breed: 'Domestic shorthair',
  birth_date: '2019-04-02',
  microchip: null,
  sex: 'female',
  altered: 'altered',
  presence: { state: 'home' },
  closed_at: null,
};

const queryClients: QueryClient[] = [];

afterEach(() => {
  cleanup();
  mock.restoreAll();
  for (const client of queryClients.splice(0)) client.clear();
});

interface Spies {
  submitted: PetFormSubmit[];
  cancelled: number;
  closed: number;
  deleted: number;
}

async function renderPetForm(pet: GetPetResponseDTO | undefined = MITTENS) {
  const spies: Spies = { submitted: [], cancelled: 0, closed: 0, deleted: 0 };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  queryClients.push(client);
  client.setQueryData(['settings'], createDefaultSettingsResponse());

  // `useUnsavedBlocker` needs a data router; a plain MemoryRouter will not do.
  const router = createMemoryRouter(
    [
      {
        path: '/settings/pets/:id',
        element: (
          <PetForm
            pet={pet}
            onSubmit={async (values) => {
              spies.submitted.push(values);
              return true;
            }}
            onCancel={() => {
              spies.cancelled += 1;
            }}
            onCloseProfile={async () => {
              spies.closed += 1;
            }}
            onReopenProfile={async () => {}}
            onDelete={() => {
              spies.deleted += 1;
            }}
          />
        ),
      },
      { path: '/settings', element: <p>settings</p> },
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
  return { spies, router };
}

const saveButton = () => screen.getByRole('button', { name: 'Save Changes' });

function chooseInput(): HTMLInputElement {
  const [, input] = document.body.querySelectorAll('input[type="file"]');
  assert.ok(input instanceof HTMLInputElement);
  return input;
}

const photoFile = (bytes: number, type = 'image/jpeg') =>
  new File([new Uint8Array(bytes)], 'mittens', { type });

function stageImage(): HTMLImageElement {
  const image = screen.getByRole('dialog').querySelector('img');
  assert.ok(image);
  return image;
}

/** Picks a photo and plays the load that jsdom never fires. */
async function pickPhoto(user: UserEvent, file = photoFile(1)): Promise<File> {
  await user.upload(chooseInput(), file);
  const image = stageImage();
  Object.defineProperty(image, 'naturalWidth', { value: 3000 });
  Object.defineProperty(image, 'naturalHeight', { value: 4000 });
  fireEvent.load(image);
  return file;
}

/** jsdom has no canvas; this one draws nothing and encodes a stand-in. */
function stubCanvas() {
  const { prototype } = window.HTMLCanvasElement;
  mock.method(prototype, 'getContext', () => ({ drawImage: () => {} }));
  mock.method(prototype, 'toBlob', (done: BlobCallback, type?: string) =>
    done(new Blob(['small'], { type })),
  );
}

describe('PetForm', () => {
  it('keeps Save disabled until something changes', async () => {
    const user = userEvent.setup();
    await renderPetForm();

    assert.equal(saveButton().hasAttribute('disabled'), true);
    await user.type(screen.getByLabelText(/^Breed/), ' mix');
    assert.equal(saveButton().hasAttribute('disabled'), false);
  });

  it('names the altered field after the pet’s sex', async () => {
    const user = userEvent.setup();
    await renderPetForm();

    assert.ok(screen.getByLabelText('Spayed'));
    await user.selectOptions(screen.getByLabelText('Sex'), 'male');
    assert.ok(screen.getByLabelText('Neutered'));
  });

  it('sends a presence change', async () => {
    const user = userEvent.setup();
    const { spies } = await renderPetForm();

    await user.selectOptions(screen.getByLabelText('Pet presence'), 'vet');
    await user.click(saveButton());
    assert.deepEqual(spies.submitted[0]?.presence, {
      state: 'away',
      context: 'vet',
    });
  });

  it('sends no presence when only other fields changed', async () => {
    const user = userEvent.setup();
    const { spies } = await renderPetForm();

    await user.type(screen.getByLabelText(/^Breed/), ' mix');
    await user.click(saveButton());
    assert.equal(spies.submitted[0]?.presence, null);
  });

  it('takes a photo over the upload limit and saves the small crop', async () => {
    const user = userEvent.setup();
    const { spies } = await renderPetForm();
    stubCanvas();

    const original = await pickPhoto(user, photoFile(PET_AVATAR_MAX_BYTES + 1));
    await user.click(screen.getByRole('button', { name: 'Use photo' }));
    await waitFor(() => assert.equal(screen.queryByRole('dialog'), null));
    await user.click(saveButton());

    const photo = spies.submitted[0]?.photo;
    assert.ok(photo?.kind === 'replace');
    assert.notEqual(photo.file, original);
    assert.equal(photo.file.type, 'image/jpeg');
  });

  it('saves a photo that may be transparent in a type that keeps it', async () => {
    const user = userEvent.setup();
    const { spies } = await renderPetForm();
    stubCanvas();

    await pickPhoto(user, photoFile(1, 'image/webp'));
    await user.click(screen.getByRole('button', { name: 'Use photo' }));
    await waitFor(() => assert.equal(screen.queryByRole('dialog'), null));
    await user.click(saveButton());

    const photo = spies.submitted[0]?.photo;
    assert.ok(photo?.kind === 'replace');
    assert.equal(photo.file.type, 'image/png');
  });

  it('asks before leaving while a photo is being positioned', async () => {
    const user = userEvent.setup();
    const { router } = await renderPetForm();

    await pickPhoto(user);
    await act(() => router.navigate('/settings'));

    assert.ok(screen.getByText('Discard unsaved changes?'));
    assert.equal(router.state.location.pathname, '/settings/pets/1');
  });

  it('keeps the old photo when positioning is cancelled', async () => {
    const user = userEvent.setup();
    await renderPetForm();

    await pickPhoto(user);
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    assert.equal(screen.queryByRole('dialog'), null);
    assert.equal(saveButton().hasAttribute('disabled'), true);
  });

  it('says so when the photo cannot be opened', async () => {
    const user = userEvent.setup();
    await renderPetForm();

    await user.upload(chooseInput(), photoFile(1));
    fireEvent.error(stageImage());

    assert.match(screen.getByRole('alert').textContent, /Couldn't open/);
  });

  it('closes the profile only once the dialog confirms it', async () => {
    const user = userEvent.setup();
    const { spies } = await renderPetForm();

    await user.click(screen.getByRole('button', { name: 'Close…' }));
    assert.equal(spies.closed, 0);
    await user.click(screen.getByRole('button', { name: 'Close profile' }));

    assert.equal(spies.closed, 1);
  });

  it('deletes only once the dialog confirms it', async () => {
    const user = userEvent.setup();
    const { spies } = await renderPetForm();

    await user.click(screen.getByRole('button', { name: 'Delete…' }));
    assert.equal(spies.deleted, 0);
    await user.click(screen.getByRole('button', { name: 'Delete forever' }));

    assert.equal(spies.deleted, 1);
  });

  it('leaves on Cancel without saving the edits', async () => {
    const user = userEvent.setup();
    const { spies } = await renderPetForm();

    await user.type(screen.getByLabelText(/^Breed/), ' mix');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    assert.equal(spies.cancelled, 1);
    assert.deepEqual(spies.submitted, []);
  });

  it('hides presence and offers Reopen once the profile is closed', async () => {
    await renderPetForm({
      ...MITTENS,
      presence: { state: 'away', context: 'profile_closed' },
      closed_at: '2026-10-20T09:00:00.000Z',
    });

    assert.equal(screen.queryByLabelText('Pet presence'), null);
    assert.ok(screen.getByRole('button', { name: 'Reopen' }));
  });
});
