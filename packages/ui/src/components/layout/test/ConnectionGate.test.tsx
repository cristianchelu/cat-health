import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { act, cleanup, screen } from '@testing-library/react';
import { AxiosError, type InternalAxiosRequestConfig } from 'axios';

import '@/i18n';
import apiClient from '@/api/apiClient';
import { watchConnection } from '@/lib/connection';
import { renderWithProviders } from '@/test/render.tsx';
import ConnectionGate from '../ConnectionGate.tsx';

/** What a request meets: the server's status, a login in front of it, or nothing. */
type Answer = number | 'login redirect' | 'login page' | null;
let answerTo: (url: string) => Answer;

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

const LOGIN_PAGE = '<!doctype html><title>Log in</title>';

apiClient.defaults.adapter = async (config) => {
  const answer = answerTo(config.url ?? '');
  if (answer === null || answer === 'login redirect')
    throw new AxiosError('Down', undefined, config);
  if (answer === 'login page')
    return {
      data: LOGIN_PAGE,
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'text/html' },
      config,
    };
  if (answer !== 200) throw refusal(config, answer);
  return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
};

globalThis.fetch = async (_input, init) => {
  const answer = answerTo('/healthcheck');
  /* A redirect that is not followed has status 0, like `Response.error()`. */
  if (answer === 'login redirect' && init?.redirect === 'manual')
    return Response.error();
  if (answer === null || answer === 'login redirect')
    throw new TypeError('Failed to fetch');
  if (answer === 'login page')
    return new Response(LOGIN_PAGE, {
      headers: { 'content-type': 'text/html' },
    });
  return Response.json({ status: 'ok' }, { status: answer });
};

let reloads = 0;
watchConnection(() => {
  reloads += 1;
});

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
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
  answerTo = () => 200;
  hasNetwork = true;
  await pass(1500);
  cleanup();
  reloads = 0;
  window.sessionStorage.clear();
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
    answerTo = () => null;
    await openAppAndRead('/pets');
    await pass(3000);
    assert.ok(screen.getByRole('alert'));
    assert.equal(screen.queryByText('Dinner at six'), null);

    answerTo = () => 200;
    await pass(1500);

    assert.equal(screen.queryByRole('alert'), null);
    assert.ok(screen.getByText('Dinner at six'));
  });

  it('says whether the network or the server is missing, as that changes', async () => {
    hasNetwork = false;
    answerTo = () => null;
    await openAppAndRead('/pets');
    await pass(3000);
    assert.equal(screen.getByRole('alert').textContent, 'No network');

    hasNetwork = true;
    await act(async () => window.dispatchEvent(new Event('online')));

    assert.equal(screen.getByRole('alert').textContent, 'Server unavailable');
  });

  it('shows when only a proxy answers for the server', async () => {
    answerTo = () => 502;
    await openAppAndRead('/pets');

    await pass(3000);

    assert.ok(screen.getByRole('alert'));
  });

  it('stays away when the connection drops for a moment', async () => {
    answerTo = () => null;
    await openAppAndRead('/pets');
    await pass(900);
    assert.equal(screen.queryByRole('alert'), null);

    answerTo = () => 200;
    await pass(3000);

    assert.equal(screen.queryByRole('alert'), null);
  });

  it('stays away while the server is there, whatever else goes unanswered', async () => {
    answerTo = (url) => (url === '/healthcheck' ? 200 : null);
    await openAppAndRead('/pets');

    await pass(3000);

    assert.equal(screen.queryByRole('alert'), null);
  });

  it('stays away when the server says a device is offline', async () => {
    answerTo = (url) => (url === '/devices/1' ? 503 : 200);
    await openAppAndRead('/devices/1');

    await pass(3000);

    assert.equal(screen.queryByRole('alert'), null);
  });
});

describe('a login in front of the server', () => {
  const LOGINS: Answer[] = ['login redirect', 'login page', 401];

  for (const login of LOGINS) {
    it(`gets to show itself when it answers with a ${login}`, async () => {
      answerTo = () => login;
      await openAppAndRead('/pets');

      await pass(3000);

      assert.equal(reloads, 1);
    });
  }

  it('gets another chance when the page came back without it', async () => {
    answerTo = () => 'login redirect';
    await openAppAndRead('/pets');

    await pass(32_000);

    assert.equal(reloads, 2);
  });

  it('never hands its page to a screen as data', async () => {
    answerTo = () => 'login page';

    await assert.rejects(apiClient.get('/pets'));
  });

  it('is not looked for when the server is down', async () => {
    answerTo = () => null;
    await openAppAndRead('/pets');

    await pass(3000);

    assert.ok(screen.getByRole('alert'));
    assert.equal(reloads, 0);
  });

  it('is not looked for when the server itself refuses a request', async () => {
    answerTo = (url) => (url === '/pets' ? 403 : 200);
    await openAppAndRead('/pets');

    await pass(3000);

    assert.equal(reloads, 0);
  });
});
