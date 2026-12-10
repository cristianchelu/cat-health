import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import * as React from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createDefaultSettingsResponse } from 'shared';

import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { useDateWindowNavigation } from '../useDateWindowNavigation.ts';

const queryClients: QueryClient[] = [];

/** Bucharest is UTC+2 in winter, so this instant is already 10 December there. */
const JUST_BEFORE_MIDNIGHT_UTC = Date.UTC(2026, 11, 9, 22, 30);

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: JUST_BEFORE_MIDNIGHT_UTC });
});

afterEach(() => {
  cleanup();
  mock.timers.reset();
  for (const client of queryClients.splice(0)) client.clear();
});

function renderWindow(
  options: Parameters<typeof useDateWindowNavigation>[0] = {},
  timezone = 'Europe/Bucharest',
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  queryClients.push(client);
  client.setQueryData(['settings'], {
    ...createDefaultSettingsResponse(),
    timezone,
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>{children}</RegionalPreferencesProvider>
    </QueryClientProvider>
  );
  return renderHook(() => useDateWindowNavigation(options), { wrapper });
}

describe('useDateWindowNavigation', () => {
  it('starts on today in the household timezone, not in UTC', () => {
    const { result } = renderWindow();
    assert.equal(result.current.dateRange.startDate, '2026-12-10');
    assert.equal(result.current.dateRange.endDate, '2026-12-10');
    assert.equal(result.current.dateRange.type, 'day');
    assert.equal(result.current.isCurrentWindow, true);
  });

  it('turns the day into the instants that bound it in Bucharest', () => {
    const { result } = renderWindow();
    assert.equal(result.current.startTime, '2026-12-09T22:00:00.000Z');
    assert.equal(result.current.endTime, '2026-12-10T21:59:59.999Z');
  });

  it('steps back a day and is no longer the current window', () => {
    const { result } = renderWindow();
    act(() => result.current.goToPreviousWindow());
    assert.equal(result.current.dateRange.endDate, '2026-12-09');
    assert.equal(result.current.isCurrentWindow, false);
  });

  it('steps forward again to today', () => {
    const { result } = renderWindow();
    act(() => result.current.goToPreviousWindow());
    act(() => result.current.goToNextWindow());
    assert.equal(result.current.dateRange.endDate, '2026-12-10');
    assert.equal(result.current.isCurrentWindow, true);
  });

  it('does not step past today', () => {
    const { result } = renderWindow();
    act(() => result.current.goToNextWindow());
    assert.equal(result.current.dateRange.endDate, '2026-12-10');
  });

  it('jumps back to today from far in the past', () => {
    const { result } = renderWindow();
    act(() => result.current.goToPreviousWindow());
    act(() => result.current.goToPreviousWindow());
    act(() => result.current.goToPreviousWindow());
    assert.equal(result.current.dateRange.endDate, '2026-12-07');
    act(() => result.current.resetToCurrentWindow());
    assert.equal(result.current.dateRange.endDate, '2026-12-10');
    assert.equal(result.current.isCurrentWindow, true);
  });

  it('is a week ending today for a seven day window, marked custom', () => {
    const { result } = renderWindow({ days: 7 });
    assert.deepEqual(result.current.dateRange, {
      startDate: '2026-12-04',
      endDate: '2026-12-10',
      type: 'custom',
    });
  });

  it('moves a seven day window by whole weeks', () => {
    const { result } = renderWindow({ days: 7 });
    act(() => result.current.goToPreviousWindow());
    assert.equal(result.current.dateRange.startDate, '2026-11-27');
    assert.equal(result.current.dateRange.endDate, '2026-12-03');
  });

  it('clamps a seven day window that would end after today back onto the current week', () => {
    const { result } = renderWindow({ days: 7 });
    act(() => result.current.goToPreviousWindow());
    act(() => result.current.goToNextWindow());
    act(() => result.current.goToNextWindow());
    assert.equal(result.current.dateRange.endDate, '2026-12-10');
    assert.equal(result.current.dateRange.startDate, '2026-12-04');
  });

  it('crosses a month boundary', () => {
    mock.timers.setTime(Date.UTC(2026, 11, 1, 10));
    const { result } = renderWindow();
    act(() => result.current.goToPreviousWindow());
    assert.equal(result.current.dateRange.endDate, '2026-11-30');
  });

  it('starts a window on a given end date instead of today', () => {
    const { result } = renderWindow({
      initialEndDate: new Date(Date.UTC(2026, 10, 20, 10)),
    });
    assert.equal(result.current.dateRange.endDate, '2026-11-20');
    assert.equal(result.current.isCurrentWindow, false);
  });

  it('measures the 23-hour day Bucharest loses to the spring clock change', () => {
    mock.timers.setTime(Date.UTC(2027, 2, 28, 10));
    const { result } = renderWindow();
    assert.equal(result.current.dateRange.endDate, '2027-03-28');
    assert.equal(result.current.startTime, '2027-03-27T22:00:00.000Z');
    assert.equal(result.current.endTime, '2027-03-28T20:59:59.999Z');
  });

  it('steps back from the day after the clock change onto the 23-hour day', () => {
    mock.timers.setTime(Date.UTC(2027, 2, 29, 10));
    const { result } = renderWindow();
    act(() => result.current.goToPreviousWindow());
    assert.equal(result.current.dateRange.endDate, '2027-03-28');
    assert.equal(result.current.startTime, '2027-03-27T22:00:00.000Z');
    assert.equal(result.current.endTime, '2027-03-28T20:59:59.999Z');
  });

  it('steps back over the 25-hour day of the autumn clock change without skipping or repeating one', () => {
    mock.timers.setTime(Date.UTC(2026, 9, 26, 10));
    const { result } = renderWindow();
    assert.equal(result.current.dateRange.endDate, '2026-10-26');
    act(() => result.current.goToPreviousWindow());
    assert.equal(result.current.dateRange.endDate, '2026-10-25');
    assert.equal(result.current.startTime, '2026-10-24T21:00:00.000Z');
    assert.equal(result.current.endTime, '2026-10-25T21:59:59.999Z');
    act(() => result.current.goToPreviousWindow());
    assert.equal(result.current.dateRange.endDate, '2026-10-24');
  });

  it('reads the calendar day in the chosen timezone, so the same instant is the 9th in UTC', () => {
    const { result } = renderWindow({}, 'UTC');
    assert.equal(result.current.dateRange.endDate, '2026-12-09');
    assert.equal(result.current.startTime, '2026-12-09T00:00:00.000Z');
  });
});
