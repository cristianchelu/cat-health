import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { ReactElement } from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  GetEventListItemDTO,
  GetEventMediaResponseDTO,
  GetEventsResponseDTO,
  GetPetResponseDTO,
} from 'shared';

import ReferenceImagePicker from '../ReferenceImagePicker.tsx';
import TestRecognitionModal from '../TestRecognitionModal.tsx';
import apiClient from '@/api/apiClient';
import { getBooleanValue, isRecord } from '@/lib/utils';
import { renderWithProviders } from '@/test/render.tsx';

const PET: GetPetResponseDTO = {
  id: 70001,
  name: 'Luna',
  breed: 'Ragdoll',
  birth_date: null,
  microchip: null,
  sex: 'unknown',
  altered: 'unknown',
  presence: null,
  closed_at: null,
};

/** A visit the camera device saw, its pet named by a chip read nobody reviewed. */
const CHIP_READ: GetEventListItemDTO = {
  id: 70101,
  parent_event_id: null,
  pet_id: PET.id,
  caused_by: 'pet',
  attributed_by: 'microchip',
  device_id: 7,
  timestamp: '2026-09-01T08:00:00.000Z',
  timestamp_precision: null,
  recorded_at: null,
  data: {
    type: 'litterbox_use',
    elimination_type: 'urination',
    elimination_weight: 30,
    duration: 40,
  },
  human_reviewed: false,
  deleted: false,
  attention: [],
  note: null,
  note_updated_at: null,
};

/** The same pet matched by weight, which nobody reviewed either. */
const WEIGHT_GUESS: GetEventListItemDTO = {
  ...CHIP_READ,
  id: 70102,
  attributed_by: 'weight',
};

/** What the server answers for each filter the dialogs could send. */
function eventsMatching(params: unknown): GetEventsResponseDTO {
  const query = isRecord(params) ? params : {};
  const reviewed = getBooleanValue(query, 'human_reviewed');
  const confirmed = getBooleanValue(query, 'pet_confirmed');
  const data = [CHIP_READ, WEIGHT_GUESS].filter(
    (event) =>
      (reviewed === undefined || event.human_reviewed === reviewed) &&
      (confirmed === undefined || (event === CHIP_READ) === confirmed),
  );
  return { data, total: data.length, limit: 100, offset: 0, hasMore: false };
}

function snapshotOf(eventId: number): GetEventMediaResponseDTO {
  return [
    {
      id: eventId,
      created_at: 0,
      file_path: `snapshots/${eventId}.jpg`,
      mime_type: 'image/jpeg',
      file_size: 1,
      description: null,
      metadata: null,
      relation: 'snapshot',
    },
  ];
}

/* Installed for the life of the process — see LogFoodSheet's test for why a
   restore mid-run lets a late refetch escape to the network. */
apiClient.defaults.adapter = async (config) => {
  const url = config.url ?? '';
  const mediaOf = /^\/events\/(\d+)\/media$/.exec(url);
  const data = mediaOf
    ? snapshotOf(Number(mediaOf[1]))
    : url === '/events'
      ? eventsMatching(config.params)
      : PET;
  return { data, status: 200, statusText: 'OK', headers: {}, config };
};

const queryClients: QueryClient[] = [];

afterEach(() => {
  cleanup();
  for (const client of queryClients.splice(0)) {
    client.clear();
  }
});

async function renderDialog(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  queryClients.push(client);
  return renderWithProviders(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

async function photosOffered(): Promise<string[]> {
  await waitFor(() => assert.ok(screen.queryAllByRole('img').length > 0));
  return screen.getAllByRole('img').map((img) => img.getAttribute('src') ?? '');
}

describe('photos offered to a recognizer', () => {
  it('tests recognition on a chip-read visit, not on a weight guess', async () => {
    await renderDialog(
      <TestRecognitionModal isOpen onClose={() => {}} deviceId={7} />,
    );

    assert.deepEqual(await photosOffered(), [
      `api/media/snapshots/${CHIP_READ.id}.jpg`,
    ]);
  });

  it('offers a chip-read visit as a reference photo, not a weight guess', async () => {
    await renderDialog(
      <ReferenceImagePicker
        isOpen
        onClose={() => {}}
        petId={PET.id}
        sourceDeviceId={7}
        onSelect={() => {}}
      />,
    );

    assert.deepEqual(await photosOffered(), [
      `api/media/snapshots/${CHIP_READ.id}.jpg`,
    ]);
  });
});
