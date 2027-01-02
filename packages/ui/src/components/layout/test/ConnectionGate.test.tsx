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

/** What `redirect: 'manual'` yields in a browser; Node cannot construct one. */
const LOGIN_REDIRECT = { type: 'opaqueredirect', status: 0 } as Response;

/** Whether a login proxy answers in place of the server. */
let isSignedOut = false;
globalThis.fetch = async (_input, init) => {
  if (isSignedOut && init?.redirect === 'manual') return LOGIN_REDIRECT;
  throw new TypeError('Failed to fetch');
};

let openedPages: string[] = [];
watchConnection((url) => openedPages.push(url));

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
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
  isSignedOut = false;
  await pass(1500);
  cleanup();
  openedPages = [];
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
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

describe('an expired sign-in at a login proxy', () => {
  beforeEach(() => {
    statusOf = () => null;
    isSignedOut = true;
  });

  it('loads the same page from the server, where the proxy can ask for it', async () => {
    window.history.replaceState(null, '', '/devices/2?tab=battery#top');
    await openAppAndRead('/pets');

    await pass(3000);

    assert.deepEqual(openedPages, [
      `${window.location.origin}/devices/2?tab=battery&sign-in=1#top`,
    ]);
  });

  it('tries again later when the page came back still signed out', async () => {
    await openAppAndRead('/pets');
    await pass(3000);
    assert.equal(openedPages.length, 1);

    await pass(60_000);

    assert.ok(openedPages.length > 1);
  });

  it('leaves the page alone when the server is down', async () => {
    isSignedOut = false;
    await openAppAndRead('/pets');

    await pass(3000);

    assert.ok(screen.getByRole('alert'));
    assert.deepEqual(openedPages, []);
  });
});
