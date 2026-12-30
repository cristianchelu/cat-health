import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen } from '@testing-library/react';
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
}

/** Opens the card for a cat last weighed `daysAgo`. */
async function openCard({
  weight,
  targetWeight,
  daysAgo = 0,
  todayTracked = true,
  weightJustBefore = weight,
}: Weighed) {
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
    suddenChange: null,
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
        <WeightTrendCard petId={1} />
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
    await screen.findByText('-.-- kg');
    assert.equal(screen.queryByText(/over/), null);
  });
});
