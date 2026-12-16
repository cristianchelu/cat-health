import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createDefaultSettingsResponse,
  type GetEventListItemDTO,
} from 'shared';

import EventTimelineItem from '../EventTimelineItem.tsx';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

/** A meal a feeder reported and its chip read named. */
const CHIP_MEAL: GetEventListItemDTO = {
  id: 1,
  parent_event_id: null,
  pet_id: 70001,
  caused_by: 'pet',
  attributed_by: 'microchip',
  device_id: 2,
  timestamp: '2026-09-01T08:00:00.000Z',
  timestamp_precision: null,
  recorded_at: null,
  data: { type: 'food_intake', food_type: 'dry', amount: 12 },
  human_reviewed: false,
  note: null,
  note_updated_at: null,
};

const UNKNOWN_MEAL: GetEventListItemDTO = {
  ...CHIP_MEAL,
  pet_id: null,
  caused_by: 'unknown',
  attributed_by: null,
};

const GUESSED_DRINK: GetEventListItemDTO = {
  ...CHIP_MEAL,
  attributed_by: 'recognizer',
  data: { type: 'water_intake', amount: 14 },
};

/* Connectivity rows were written with the flag set before it meant a review. */
const ONLINE: GetEventListItemDTO = {
  ...UNKNOWN_MEAL,
  data: { type: 'device_connectivity', state: 'online' },
  human_reviewed: true,
};

const queryClients: QueryClient[] = [];

async function renderRow(event: GetEventListItemDTO) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, staleTime: Infinity },
    },
  });
  queryClients.push(client);
  client.setQueryData(['settings'], createDefaultSettingsResponse());
  client.setQueryData(['pets'], []);
  return renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <ul>
          <EventTimelineItem event={event} showDevice={false} />
        </ul>
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
}

function marks(): string[] {
  return ['Pet identified', 'Reviewed'].filter(
    (label) => screen.queryByLabelText(label) != null,
  );
}

describe('the check mark on a timeline row', () => {
  afterEach(() => {
    cleanup();
    for (const client of queryClients.splice(0)) {
      client.clear();
    }
  });

  it('marks a chip-read meal as pet identified', async () => {
    await renderRow(CHIP_MEAL);
    assert.deepEqual(marks(), ['Pet identified']);
  });

  it('marks it reviewed once a person confirmed it', async () => {
    await renderRow({ ...CHIP_MEAL, human_reviewed: true });
    assert.deepEqual(marks(), ['Reviewed']);
  });

  it('leaves a guessed drink unmarked until someone reviews it', async () => {
    await renderRow(GUESSED_DRINK);
    assert.deepEqual(marks(), []);
  });

  it('leaves a meal no chip named unmarked', async () => {
    await renderRow(UNKNOWN_MEAL);
    assert.deepEqual(marks(), []);
  });

  it('leaves a system event unmarked', async () => {
    await renderRow(ONLINE);
    assert.deepEqual(marks(), []);
  });
});
