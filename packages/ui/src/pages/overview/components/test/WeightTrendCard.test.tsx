import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { subDays, subSeconds } from 'date-fns';
import {
  createDefaultSettingsResponse,
  type WeightTrendsResponseDTO,
} from 'shared';

import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { formatCalendarDate } from '@/lib/utils';
import { renderWithProviders } from '@/test/render.tsx';
import WeightTrendCard from '../WeightTrendCard.tsx';

const TIMEZONE = 'UTC';
const queryClients: QueryClient[] = [];
let trends: WeightTrendsResponseDTO;
let openedEvents: number[] = [];

apiClient.defaults.adapter = async (config) => ({
  data: trends,
  status: 200,
  statusText: 'OK',
  headers: {},
  config,
});

afterEach(() => {
  cleanup();
  for (const client of queryClients.splice(0)) client.clear();
});

interface Weighed {
  weight: number;
  targetWeight: number | null;
  daysAgo?: number;
  todayTracked?: boolean;
  /** What a weigh-in a second before the last one said. */
  weightJustBefore?: number;
  /** What she weighed before a sudden change, when there was one. */
  referenceWeight?: number;
}

/** Opens the card for a cat last weighed `daysAgo`. */
async function openCard({
  weight,
  targetWeight,
  daysAgo = 0,
  todayTracked = true,
  weightJustBefore = weight,
  referenceWeight,
}: Weighed) {
  openedEvents = [];
  const now = new Date();
  const last = subDays(now, daysAgo);
  const pointAt = (at: Date, grams: number) => ({
    date: formatCalendarDate(at, TIMEZONE),
    weight: grams,
    timestamp: at.toISOString(),
    tracked: true,
  });
  trends = {
    points: [
      pointAt(subDays(last, 5), weight),
      pointAt(subSeconds(last, 1), weightJustBefore),
      pointAt(last, weight),
    ],
    untrackedIntervals: [],
    untrackedDayIntervals: [],
    rangeStart: subDays(now, 15).toISOString(),
    rangeEnd: now.toISOString(),
    todayTracked,
    targetWeight,
    suddenChange:
      referenceWeight === undefined
        ? null
        : {
            eventId: 77,
            referenceWeight,
            since: subDays(last, 1).toISOString(),
          },
  };

  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, staleTime: Infinity },
    },
  });
  queryClients.push(client);
  client.setQueryData(['settings'], {
    ...createDefaultSettingsResponse(),
    timezone: TIMEZONE,
  });
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <WeightTrendCard
          petId={1}
          onOpenEvent={(eventId) => openedEvents.push(eventId)}
        />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
}

describe('WeightTrendCard', () => {
  it('says how far over her target she is', async () => {
    await openCard({ weight: 7170, targetWeight: 6500 });
    assert.ok(await screen.findByText('670 g over target'));
  });

  it('says how far under her target she is, in kilograms from one up', async () => {
    await openCard({ weight: 2550, targetWeight: 4000 });
    assert.ok(await screen.findByText('1.45 kg under target'));
  });

  it('says so when she is on target', async () => {
    await openCard({ weight: 6520, targetWeight: 6500 });
    assert.ok(await screen.findByText('On target'));
  });

  it('shows the latest of several weigh-ins in one day', async () => {
    await openCard({
      weight: 4100,
      weightJustBefore: 4700,
      targetWeight: 4000,
    });
    assert.ok(await screen.findByText('4.10 kg'));
    assert.ok(screen.getByText('100 g over target'));
  });

  it("keeps the time of today's weight for a cat without a target", async () => {
    await openCard({ weight: 7170, targetWeight: null });
    assert.ok(await screen.findByText(/^today at/));
  });

  it('dates a weight that is not from today', async () => {
    await openCard({ weight: 7170, targetWeight: 6500, daysAgo: 2 });
    assert.ok(await screen.findByText(/^670 g over target · .*\d/));
  });

  it('makes no claim about her target on a day she could not be weighed', async () => {
    await openCard({ weight: 7170, targetWeight: 6500, todayTracked: false });
    // The number's placeholder also stands in while the card loads.
    await screen.findByText(/^today at/);
    assert.ok(screen.getByText('-.-- kg'));
    assert.equal(screen.queryByText(/over/), null);
  });

  it('says how much she suddenly lost, in place of the target', async () => {
    await openCard({ weight: 6600, targetWeight: 6500, referenceWeight: 7020 });
    assert.ok(await screen.findByText('420 g lost'));
    assert.ok(screen.getByRole('img', { name: 'Sudden weight loss' }));
  });

  it('says how much she suddenly gained', async () => {
    await openCard({ weight: 5060, targetWeight: null, referenceWeight: 4540 });
    assert.ok(await screen.findByText('520 g gained'));
    assert.ok(screen.getByRole('img', { name: 'Sudden weight gain' }));
  });

  it('keeps the alarm on a day she could not be weighed', async () => {
    await openCard({
      weight: 6600,
      targetWeight: 6500,
      referenceWeight: 7020,
      daysAgo: 1,
      todayTracked: false,
    });
    assert.ok(await screen.findByRole('img', { name: 'Sudden weight loss' }));
    assert.ok(screen.getByText('-.-- kg'));
    assert.equal(screen.queryByText(/lost/), null);
  });

  it('opens the weigh-in behind a sudden change', async () => {
    await openCard({ weight: 6600, targetWeight: null, referenceWeight: 7020 });
    fireEvent.click(await screen.findByRole('button'));
    assert.deepEqual(openedEvents, [77]);
  });

  it('is no button without a sudden change', async () => {
    await openCard({ weight: 6600, targetWeight: null });
    await screen.findByText('6.60 kg');
    assert.equal(screen.queryByRole('button'), null);
  });
});
