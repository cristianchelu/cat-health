import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it, mock } from 'node:test';

import { PetKitClient } from '../client/PetKitClient.ts';
import { PETKIT_API_PATHS, PETKIT_BASE_URLS } from '../const/endpoints.ts';
import { PetKitAuthenticationError } from '../errors.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));

function loadFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8'));
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('PetKitClient', () => {
  after(() => {
    mock.restoreAll();
  });

  it('resolves the regional gateway and stores the login session', async () => {
    const regionServers = loadFixture('region-servers.json');
    const loginResponse = loadFixture('login-response.json');

    const fetchMock = mock.method(
      globalThis,
      'fetch',
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);

        if (url.includes(PETKIT_API_PATHS.regionServers)) {
          return jsonResponse({ result: regionServers });
        }

        if (url.endsWith(PETKIT_API_PATHS.login) && init?.method === 'POST') {
          return jsonResponse(loginResponse);
        }

        throw new Error(`Unexpected fetch: ${url} ${init?.method ?? 'GET'}`);
      },
    );

    const client = new PetKitClient({
      username: 'cat@example.com',
      password: 'secret',
      region: 'DE',
      timezone: 'Europe/Berlin',
    });

    const session = await client.login();

    assert.equal(session.id, 'session-token-abc');
    assert.equal(client.getBaseUrl(), 'https://api.eu-pet.com/latest/');
    assert.equal(client.getRegion(), 'de');
    assert.equal(fetchMock.mock.callCount(), 2);
  });

  it('uses the China gateway directly when region is cn', async () => {
    const loginResponse = loadFixture('login-response.json');

    const fetchMock = mock.method(
      globalThis,
      'fetch',
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);

        if (url.includes(PETKIT_API_PATHS.regionServers)) {
          throw new Error('China login should not fetch region servers');
        }

        if (
          url.startsWith(PETKIT_BASE_URLS.china) &&
          url.endsWith(PETKIT_API_PATHS.login)
        ) {
          assert.equal(init?.method, 'POST');
          return jsonResponse(loginResponse);
        }

        throw new Error(`Unexpected fetch: ${url}`);
      },
    );

    const client = new PetKitClient({
      username: 'cat@example.com',
      password: 'secret',
      region: 'cn',
    });

    await client.login();

    assert.equal(client.getBaseUrl(), PETKIT_BASE_URLS.china);
    assert.equal(fetchMock.mock.callCount(), 1);
  });

  it('refreshes the session with F-Session headers', async () => {
    const regionServers = loadFixture('region-servers.json');
    const loginResponse = loadFixture('login-response.json');
    const refreshResponse = loadFixture('refresh-session-response.json');

    mock.method(
      globalThis,
      'fetch',
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);

        if (url.includes(PETKIT_API_PATHS.regionServers)) {
          return jsonResponse({ result: regionServers });
        }

        if (url.endsWith(PETKIT_API_PATHS.login)) {
          return jsonResponse(loginResponse);
        }

        if (url.endsWith(PETKIT_API_PATHS.refreshSession)) {
          assert.equal(init?.method, 'POST');
          const headers = new Headers(init?.headers);
          assert.equal(headers.get('F-Session'), 'session-token-abc');
          assert.equal(headers.get('X-Session'), 'session-token-abc');
          return jsonResponse(refreshResponse);
        }

        throw new Error(`Unexpected fetch: ${url}`);
      },
    );

    const client = new PetKitClient({
      username: 'cat@example.com',
      password: 'secret',
      region: 'DE',
    });

    await client.login();
    const refreshed = await client.refreshSession();

    assert.equal(refreshed.id, 'session-token-refreshed');
    assert.equal(client.getSession()?.id, 'session-token-refreshed');
  });

  it('fetches account data after authentication', async () => {
    const regionServers = loadFixture('region-servers.json');
    const loginResponse = loadFixture('login-response.json');
    const familyList = loadFixture('family-list-response.json');

    mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
      const url = String(input);

      if (url.includes(PETKIT_API_PATHS.regionServers)) {
        return jsonResponse({ result: regionServers });
      }
      if (url.endsWith(PETKIT_API_PATHS.login)) {
        return jsonResponse(loginResponse);
      }
      if (url.endsWith(PETKIT_API_PATHS.familyList)) {
        return jsonResponse(familyList);
      }
      if (url.endsWith(PETKIT_API_PATHS.deviceRoster)) {
        return jsonResponse({ result: { devices: [] } });
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    const client = new PetKitClient({
      username: 'cat@example.com',
      password: 'secret',
      region: 'DE',
    });

    const accounts = await client.getAccountData();

    assert.equal(accounts.length, 1);
    assert.equal(accounts[0]?.deviceList[0]?.deviceType, 't5');
    assert.equal(accounts[0]?.petList[0]?.petName, 'Mochi');
    assert.equal(client.listDevices().length, 1);
    assert.equal(client.listPets()[0]?.petId, 88);
  });

  it('merges fountain devices from roster when family list is empty', async () => {
    const regionServers = loadFixture('region-servers.json');
    const loginResponse = loadFixture('login-response.json');
    const familyList = loadFixture('family-list-empty-devices.json');
    const roster = loadFixture('device-roster-v2-response.json');

    mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
      const url = String(input);

      if (url.includes(PETKIT_API_PATHS.regionServers)) {
        return jsonResponse({ result: regionServers });
      }
      if (url.endsWith(PETKIT_API_PATHS.login)) {
        return jsonResponse(loginResponse);
      }
      if (url.endsWith(PETKIT_API_PATHS.familyList)) {
        return jsonResponse(familyList);
      }
      if (url.endsWith(PETKIT_API_PATHS.deviceRoster)) {
        return jsonResponse({ result: roster });
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    const client = new PetKitClient({
      username: 'cat@example.com',
      password: 'secret',
      region: 'DE',
    });

    const accounts = await client.getAccountData();
    assert.equal(accounts[0]?.deviceList.length, 1);
    assert.equal(accounts[0]?.deviceList[0]?.deviceType, 'w5');
    assert.equal(accounts[0]?.deviceList[0]?.deviceId, 100008812);
  });

  it('re-logins and retries when the server invalidates the session out-of-band', async () => {
    const regionServers = loadFixture('region-servers.json');
    const familyList = loadFixture('family-list-response.json');

    let loginCount = 0;
    let familyListCount = 0;

    const fetchMock = mock.method(
      globalThis,
      'fetch',
      async (input: string | URL | Request) => {
        const url = String(input);

        if (url.includes(PETKIT_API_PATHS.regionServers)) {
          // The region directory lives on passport, never on the regional
          // gateway the restored client starts with.
          assert.ok(
            url.startsWith(PETKIT_BASE_URLS.passport),
            `region servers must be fetched from passport, got ${url}`,
          );
          return jsonResponse({ result: regionServers });
        }
        if (url.endsWith(PETKIT_API_PATHS.login)) {
          loginCount += 1;
          return jsonResponse({
            result: {
              session: {
                id: 'session-token-abc',
                userId: 'user-42',
                expiresIn: 3600,
                region: 'de',
                createdAt: new Date().toISOString(),
              },
            },
          });
        }
        if (url.endsWith(PETKIT_API_PATHS.familyList)) {
          familyListCount += 1;
          // First call runs on the stale restored session and is rejected by
          // the server (code 5); the retry after re-login succeeds.
          if (familyListCount === 1) {
            return jsonResponse({
              error: { code: 5, msg: 'Login session expired' },
            });
          }
          return jsonResponse(familyList);
        }
        if (url.endsWith(PETKIT_API_PATHS.deviceRoster)) {
          return jsonResponse({ result: { devices: [] } });
        }

        throw new Error(`Unexpected fetch: ${url}`);
      },
    );

    const client = new PetKitClient({
      username: 'cat@example.com',
      password: 'secret',
      region: 'DE',
      // Restored from a persisted session: the base URL is already the regional
      // gateway, which the re-login's region lookup must not inherit.
      apiBaseUrl: 'https://api.eu-pet.com/latest/',
      // A session that is NOT locally time-expired, so ensureAuthenticated()
      // trusts it — only the server knows it was killed by a login elsewhere.
      session: {
        id: 'stale-token',
        userId: 'user-42',
        expiresIn: 3600,
        createdAt: new Date().toISOString(),
        region: 'de',
      },
    });

    const accounts = await client.getAccountData();

    assert.equal(accounts.length, 1);
    assert.equal(loginCount, 1, 'should re-login exactly once');
    assert.equal(familyListCount, 2, 'should retry the failed request once');
    assert.equal(client.getSession()?.id, 'session-token-abc');
    assert.ok(fetchMock.mock.callCount() >= 4);
  });

  it('surfaces PetKit API authentication errors', async () => {
    mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
      const url = String(input);

      if (url.includes(PETKIT_API_PATHS.regionServers)) {
        return jsonResponse({ result: loadFixture('region-servers.json') });
      }

      if (url.endsWith(PETKIT_API_PATHS.login)) {
        return jsonResponse({
          error: { code: 122, msg: 'Invalid credentials' },
        });
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    const client = new PetKitClient({
      username: 'cat@example.com',
      password: 'wrong',
      region: 'DE',
    });

    await assert.rejects(
      () => client.login(),
      (error: unknown) => {
        assert.ok(error instanceof PetKitAuthenticationError);
        return true;
      },
    );
  });
});

describe('PetKitClient.fetchRegionServers', () => {
  after(() => {
    mock.restoreAll();
  });

  it('returns grouped region servers for onboarding', async () => {
    mock.method(globalThis, 'fetch', async () => {
      return jsonResponse({ result: loadFixture('region-servers.json') });
    });

    const groups = await PetKitClient.fetchRegionServers();
    assert.ok(groups.some((group) => group.label === 'Europe'));
    assert.ok(groups.some((group) => group.gateway === PETKIT_BASE_URLS.china));
  });
});
