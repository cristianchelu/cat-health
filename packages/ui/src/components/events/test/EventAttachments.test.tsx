import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createDefaultSettingsResponse,
  type GetEventMediaResponseDTO,
} from 'shared';

import { EventAttachments } from '../EventAttachments.tsx';
import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

const requests: { method?: string; url?: string; body: unknown }[] = [];
const queryClients: QueryClient[] = [];

/* Installed for the life of the process, so a late request cannot escape to
   the network. An upload answers with a held id; the PUT echoes nothing back
   but an empty list, which is all these tests read of it. */
apiClient.defaults.adapter = async (config) => {
  requests.push({
    method: config.method,
    url: config.url,
    body:
      typeof config.data === 'string' ? JSON.parse(config.data) : config.data,
  });
  const data =
    config.url === '/uploads'
      ? {
          upload_id: 'held-1',
          mime_type: 'application/pdf',
          file_size: 10,
          width: null,
          height: null,
        }
      : [];
  return { data, status: 200, statusText: 'OK', headers: {}, config };
};

afterEach(() => {
  cleanup();
  requests.length = 0;
  for (const client of queryClients.splice(0)) client.clear();
});

const SLIP: GetEventMediaResponseDTO[number] = {
  id: 5,
  created_at: 0,
  file_path: '2026/11/14/slip.pdf',
  mime_type: 'application/pdf',
  file_size: 10,
  description: null,
  metadata: null,
  relation: 'attachment',
};

async function renderAttachments(attachments: GetEventMediaResponseDTO) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, staleTime: Infinity },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  queryClients.push(client);
  client.setQueryData(['settings'], createDefaultSettingsResponse());
  return renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <EventAttachments eventId={9} attachments={attachments} />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
}

function pickerOf(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]');
  assert.ok(input);
  return input;
}

const pdf = () =>
  new File(['%PDF-1.4'], 'urinalysis.pdf', { type: 'application/pdf' });

describe('EventAttachments', () => {
  it('opens each attachment from a tile named by its title or its kind', async () => {
    await renderAttachments([SLIP]);
    assert.ok(screen.getByRole('button', { name: 'PDF' }));
  });

  it('saves a picked file under its title beside the ones kept', async () => {
    const user = userEvent.setup();
    const { container } = await renderAttachments([SLIP]);

    await user.upload(pickerOf(container), pdf());
    const titles = screen.getAllByRole('textbox', { name: 'Title' });
    await user.type(titles[1], 'Urinalysis');
    const save = screen.getByRole('button', { name: 'Save' });
    await waitFor(() => assert.equal(save.hasAttribute('disabled'), false));
    await user.click(save);

    await waitFor(() =>
      assert.ok(requests.some((request) => request.method === 'put')),
    );
    const put = requests.find((request) => request.method === 'put');
    assert.equal(put?.url, '/events/9/attachments');
    assert.deepEqual(put?.body, {
      attachments: [
        { media_id: 5, title: '' },
        { upload_id: 'held-1', title: 'Urinalysis' },
      ],
    });
  });

  it('refuses a type it cannot attach before sending anything', async () => {
    const { container } = await renderAttachments([]);
    fireEvent.change(pickerOf(container), {
      target: {
        files: [new File(['<svg/>'], 'x.svg', { type: 'image/svg+xml' })],
      },
    });
    assert.ok(screen.getByText("This file type can't be attached."));
    assert.deepEqual(
      requests.filter((request) => request.url === '/uploads'),
      [],
    );
  });

  it('drops the picked files on Cancel without saving', async () => {
    const user = userEvent.setup();
    const { container } = await renderAttachments([]);
    await user.upload(pickerOf(container), pdf());
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    assert.equal(screen.queryByRole('textbox', { name: 'Title' }), null);
    assert.equal(
      requests.some((request) => request.method === 'put'),
      false,
    );
  });
});
