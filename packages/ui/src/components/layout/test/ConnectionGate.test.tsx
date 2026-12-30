import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { act, cleanup, screen } from '@testing-library/react';
import { AxiosError, type InternalAxiosRequestConfig } from 'axios';

import '@/i18n';
import apiClient from '@/api/apiClient';
import { watchConnection } from '@/lib/connection';
import { renderWithProviders } from '@/test/render.tsx';
import ConnectionGate from '../ConnectionGate.tsx';

/** What a request to an address meets: an answer's status, or none at all. */
let statusOf: (url: string) => number | null;

/** What the browser says of the phone's own network. */
let hasNetwork = true;
Object.defineProperty(navigator, 'onLine', { get: () => hasNetwork });

function refusal(config: InternalAxiosRequestConfig, status: number) {
  return new AxiosError('Refused', undefined, config, null, {
    data: {},
    status,
    statusText: '',
    headers: {},
    config,
  });
}

apiClient.defaults.adapter = async (config) => {
  const status = statusOf(config.url ?? '');
  if (status === null) throw new AxiosError('Down', undefined, config);
  if (status !== 200) throw refusal(config, status);
  return { data: {}, status, statusText: 'OK', headers: {}, config };
};
watchConnection();

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] });
});

/** Lets time pass in small steps, so each check is answered before the next. */
async function pass(ms: number) {
  for (let elapsed = 0; elapsed < ms; elapsed += 100) {
    await act(async () => {
      mock.timers.tick(100);
      await new Promise((resolve) => setImmediate(resolve));
    });
  }
}

/* The watch outlives a test, so each one hands it back a server that answers. */
afterEach(async () => {
  statusOf = () => 200;
  hasNetwork = true;
  await pass(1500);
  cleanup();
  mock.timers.reset();
});

async function openAppAndRead(url: string) {
  await renderWithProviders(
    <ConnectionGate>
      <p>Dinner at six</p>
    </ConnectionGate>,
  );
  await act(() => apiClient.get(url).catch(() => undefined));
}

describe('a lost connection', () => {
  it('takes the place of the page while nothing answers, and gives it back after', async () => {
    statusOf = () => null;
    await openAppAndRead('/pets');
    await pass(3000);
    assert.ok(screen.getByRole('alert'));
    assert.equal(screen.queryByText('Dinner at six'), null);

    statusOf = () => 200;
    await pass(1500);

    assert.equal(screen.queryByRole('alert'), null);
    assert.ok(screen.getByText('Dinner at six'));
  });

  it('says whether the network or the server is missing, as that changes', async () => {
    hasNetwork = false;
    statusOf = () => null;
    await openAppAndRead('/pets');
    await pass(3000);
    assert.equal(screen.getByRole('alert').textContent, 'No network');

    hasNetwork = true;
    await act(async () => window.dispatchEvent(new Event('online')));

    assert.equal(screen.getByRole('alert').textContent, 'Server unavailable');
  });

  it('shows when only a proxy answers for the server', async () => {
    statusOf = () => 502;
    await openAppAndRead('/pets');

    await pass(3000);

    assert.ok(screen.getByRole('alert'));
  });

  it('stays away when the connection drops for a moment', async () => {
    statusOf = () => null;
    await openAppAndRead('/pets');
    await pass(900);
    assert.equal(screen.queryByRole('alert'), null);

    statusOf = () => 200;
    await pass(3000);

    assert.equal(screen.queryByRole('alert'), null);
  });

  it('stays away while the server is there, whatever else goes unanswered', async () => {
    statusOf = (url) => (url === '/healthcheck' ? 200 : null);
    await openAppAndRead('/pets');

    await pass(3000);

    assert.equal(screen.queryByRole('alert'), null);
  });

  it('stays away when the server says a device is offline', async () => {
    statusOf = (url) => (url === '/devices/1' ? 503 : 200);
    await openAppAndRead('/devices/1');

    await pass(3000);

    assert.equal(screen.queryByRole('alert'), null);
  });
});
