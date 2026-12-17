import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ResponseShapeError } from '../../responseShape.ts';
import { PetKitRequest } from '../client/PetKitRequest.ts';
import {
  PetKitConnectionError,
  PetKitDeviceNotFoundError,
  PetKitServerBusyError,
} from '../errors.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeRequest(fetchImpl: typeof fetch): PetKitRequest {
  return new PetKitRequest({
    baseUrl: 'https://api.example.com/',
    timezone: 'UTC',
    fetchImpl,
    // Deterministic + instant: no real backoff waits in tests.
    sleepImpl: async () => {},
  });
}

describe('PetKitRequest retry', () => {
  it('retries transient server-busy (503) then succeeds', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      return calls < 3
        ? new Response('', { status: 503 })
        : jsonResponse({ result: { ok: true } });
    };

    const result = await makeRequest(fetchImpl).request({
      method: 'GET',
      url: 'foo',
    });

    assert.equal(calls, 3);
    assert.deepEqual(result, { ok: true });
  });

  it('gives up after its attempts on persistent server-busy', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      return new Response('', { status: 503 });
    };
    const request = new PetKitRequest({
      baseUrl: 'https://api.example.com/',
      timezone: 'UTC',
      fetchImpl,
      maxAttempts: 3,
      sleepImpl: async () => {},
    });

    await assert.rejects(
      () => request.request({ method: 'GET', url: 'foo' }),
      PetKitServerBusyError,
    );
    assert.equal(calls, 3);
  });

  it('does not retry client errors (400)', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      return new Response('', { status: 400 });
    };

    await assert.rejects(() =>
      makeRequest(fetchImpl).request({ method: 'GET', url: 'foo' }),
    );
    assert.equal(calls, 1);
  });

  it('retries a timed-out request then succeeds', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      if (calls < 2) {
        throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
      }
      return jsonResponse({ result: 'ok' });
    };

    const result = await makeRequest(fetchImpl).request({
      method: 'GET',
      url: 'foo',
    });
    assert.equal(result, 'ok');
  });

  it('classifies a generic network failure as PetKitConnectionError', async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new TypeError('ECONNREFUSED');
    };
    const request = new PetKitRequest({
      baseUrl: 'https://api.example.com/',
      timezone: 'UTC',
      fetchImpl,
      maxAttempts: 1,
      sleepImpl: async () => {},
    });

    await assert.rejects(
      () => request.request({ method: 'GET', url: 'foo' }),
      PetKitConnectionError,
    );
  });

  it('retries network errors then succeeds', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      if (calls < 2) throw new TypeError('network down');
      return jsonResponse({ result: 'ok' });
    };

    const result = await makeRequest(fetchImpl).request({
      method: 'GET',
      url: 'foo',
    });
    assert.equal(calls, 2);
    assert.equal(result, 'ok');
  });
});

describe('PetKitRequest error codes', () => {
  it('reports a device the cloud no longer knows (703) as not found, without retrying', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      return jsonResponse({ error: { code: 703, msg: 'device not exist' } });
    };

    await assert.rejects(
      makeRequest(fetchImpl).request({
        method: 'POST',
        url: 'd4h/device_detail',
      }),
      PetKitDeviceNotFoundError,
    );
    assert.equal(calls, 1);
  });
});

describe('PetKitRequest replies', () => {
  it('refuses a reply that is not JSON as the wrong shape', async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response('<html>maintenance</html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });

    await assert.rejects(
      makeRequest(fetchImpl).request({ method: 'GET', url: 'foo' }),
      ResponseShapeError,
    );
  });
});
