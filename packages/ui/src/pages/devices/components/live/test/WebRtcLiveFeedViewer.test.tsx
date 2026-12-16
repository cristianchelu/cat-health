import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import {
  CanceledError,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import type { LiveFeedSessionDTO } from 'shared';

import apiClient from '@/api/apiClient';
import { renderWithProviders } from '@/test/render.tsx';
import { WebRtcLiveFeedViewer } from '../WebRtcLiveFeedViewer.tsx';

/* -------------------------------------------------------------------------- */
/* Fake RTCPeerConnection (jsdom has no WebRTC)                               */
/* -------------------------------------------------------------------------- */

type ConnState =
  | 'closed'
  | 'connected'
  | 'connecting'
  | 'disconnected'
  | 'failed'
  | 'new';

class FakePeerConnection {
  static instances: FakePeerConnection[] = [];

  static get latest(): FakePeerConnection {
    const last = FakePeerConnection.instances.at(-1);
    if (!last) {
      throw new Error('No RTCPeerConnection was constructed');
    }
    return last;
  }

  connectionState: ConnState = 'new';
  iceGatheringState = 'complete';
  localDescription: { sdp: string } | null = null;
  onconnectionstatechange: (() => void) | null = null;
  ontrack: ((event: unknown) => void) | null = null;
  closeCalls = 0;

  constructor() {
    FakePeerConnection.instances.push(this);
  }

  addTransceiver() {}
  addEventListener() {}
  removeEventListener() {}

  createOffer() {
    return Promise.resolve({ type: 'offer' as const, sdp: 'offer-sdp' });
  }

  setLocalDescription(desc: { sdp?: string }) {
    this.localDescription = { sdp: desc.sdp ?? 'offer-sdp' };
    return Promise.resolve();
  }

  setRemoteDescription() {
    return Promise.resolve();
  }

  close() {
    // Real close() does not fire connectionstatechange synchronously.
    this.closeCalls += 1;
    this.connectionState = 'closed';
  }

  /** Test hook: simulate a browser-driven connection state transition. */
  setConnectionState(state: ConnState) {
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }
}

Object.defineProperty(globalThis, 'RTCPeerConnection', {
  configurable: true,
  writable: true,
  value: FakePeerConnection,
});

/* -------------------------------------------------------------------------- */
/* Fake transport: axios adapter with per-request deferreds                   */
/* -------------------------------------------------------------------------- */

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const sessionQueue: Array<Deferred<LiveFeedSessionDTO>> = [];
const signalQueue: Array<Deferred<{ answer_sdp: string }>> = [];
const calls: Array<{ method: string; url: string }> = [];

const enqueueSession = () => {
  const d = deferred<LiveFeedSessionDTO>();
  sessionQueue.push(d);
  return d;
};
const enqueueSignal = () => {
  const d = deferred<{ answer_sdp: string }>();
  signalQueue.push(d);
  return d;
};
const deleteCalls = () => calls.filter((call) => call.method === 'delete');

/**
 * Ties a pending response to the request's abort signal. The rejection is
 * delivered on a macrotask (like a real aborted network request) so tests can
 * interleave user actions between the abort and the settle.
 */
function withAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
): Promise<T> {
  if (!signal) {
    return promise;
  }
  if (signal.aborted) {
    return Promise.reject(new CanceledError('canceled'));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      setImmediate(() => reject(new CanceledError('canceled')));
    };
    signal.addEventListener('abort', onAbort);
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
  const method = (config.method ?? 'get').toLowerCase();
  const url = config.url ?? '';
  calls.push({ method, url });
  const ok = (data: unknown): AxiosResponse => ({
    data,
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  });
  const signal =
    config.signal instanceof AbortSignal ? config.signal : undefined;

  if (method === 'get' && /^\/devices\/\d+\/live-feed$/.test(url)) {
    const next = sessionQueue.shift();
    if (!next) {
      throw new Error(`Unexpected live-feed create: ${url}`);
    }
    return ok(await withAbort(next.promise, signal));
  }
  if (method === 'post' && /^\/devices\/\d+\/live-feed\/signal$/.test(url)) {
    const next = signalQueue.shift();
    if (!next) {
      throw new Error(`Unexpected live-feed signal: ${url}`);
    }
    return ok(await withAbort(next.promise, signal));
  }
  if (method === 'delete' && /^\/devices\/\d+\/live-feed$/.test(url)) {
    return ok({});
  }
  throw new Error(`Unexpected request: ${method} ${url}`);
};

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

const webrtcSession: LiveFeedSessionDTO = {
  mode: 'webrtc',
  session_id: 'sess-1',
  ice_servers: [],
};

/** Drains all pending microtasks plus one macrotask turn. */
const flush = () =>
  act(async () => {
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  });

const clickStart = () => {
  fireEvent.click(
    screen.getByRole('button', { name: 'devices.live_feed.start' }),
  );
};

const clickStop = () => {
  fireEvent.click(
    screen.getByRole('button', { name: 'devices.live_feed.stop' }),
  );
};

/** Renders, starts, and completes create + signal so the peer is fully set up. */
async function setUpEstablishedPeer() {
  const session = enqueueSession();
  const signal = enqueueSignal();
  await renderWithProviders(<WebRtcLiveFeedViewer key="d1" deviceId={1} />);
  clickStart();
  await act(async () => {
    session.resolve(webrtcSession);
  });
  await flush();
  await act(async () => {
    signal.resolve({ answer_sdp: 'answer-sdp' });
  });
  await flush();
  return FakePeerConnection.latest;
}

beforeEach(() => {
  sessionQueue.length = 0;
  signalQueue.length = 0;
  calls.length = 0;
  FakePeerConnection.instances.length = 0;
});

afterEach(() => {
  cleanup();
});

/* -------------------------------------------------------------------------- */
/* R4 — session teardown when a run goes stale mid-create                     */
/* -------------------------------------------------------------------------- */

describe('WebRtcLiveFeedViewer session teardown', () => {
  it('re-issues the DELETE when Stop raced the create and the session then resolves', async () => {
    const session = enqueueSession();
    await renderWithProviders(<WebRtcLiveFeedViewer key="d1" deviceId={1} />);

    clickStart();
    await flush();
    clickStop(); // fires an early DELETE while the create is still in flight
    const deletesBeforeSettle = deleteCalls().length;

    // Resolve on the microtask queue so the response beats the abort
    // rejection (macrotask): the server-side create won the race.
    await act(async () => {
      session.resolve(webrtcSession);
    });
    await flush();

    assert.ok(
      deleteCalls().length > deletesBeforeSettle,
      'expected a DELETE after the stale create resolved (session would leak)',
    );
  });

  it('re-issues the DELETE when an unmount aborted the create in flight', async () => {
    const session = enqueueSession();
    const view = await renderWithProviders(
      <WebRtcLiveFeedViewer key="d1" deviceId={1} />,
    );

    clickStart();
    await flush();
    view.unmount(); // aborts the create; server may still have created it
    const deletesBeforeSettle = deleteCalls().length;
    assert.equal(deletesBeforeSettle, 1, 'unmount issues the eager DELETE');

    await flush(); // aborted create settles

    assert.ok(
      deleteCalls().length > deletesBeforeSettle,
      'expected a re-DELETE once the aborted create settled',
    );
    void session; // intentionally left pending: abort settles the request
  });

  it('never issues a DELETE when start was never attempted', async () => {
    const view = await renderWithProviders(
      <WebRtcLiveFeedViewer key="d1" deviceId={1} />,
    );
    view.unmount();
    await flush();

    assert.equal(deleteCalls().length, 0);
  });

  it('does not let a stale settle tear down a newer start', async () => {
    const first = enqueueSession();
    const second = enqueueSession();
    const signal = enqueueSignal();
    await renderWithProviders(<WebRtcLiveFeedViewer key="d1" deviceId={1} />);

    clickStart(); // run 1: create #1 in flight
    await flush(); // create #1 reaches the fake transport
    clickStop(); // aborts create #1; rejection lands on a later macrotask
    clickStart(); // run 2 begins before create #1 settles
    assert.equal(deleteCalls().length, 1, 'stop issues the eager DELETE');

    await flush(); // create #1 settles stale while run 2 owns the device

    assert.equal(
      deleteCalls().length,
      1,
      'stale settle must not DELETE the session owned by the newer start',
    );

    // Run 2 must still be able to tear its own session down (startedRef not
    // clobbered by the stale run).
    await act(async () => {
      second.resolve(webrtcSession);
    });
    await flush();
    await act(async () => {
      signal.resolve({ answer_sdp: 'answer-sdp' });
    });
    await flush();
    clickStop();
    assert.equal(deleteCalls().length, 2, 'the newer run still tears down');
    void first; // intentionally left pending: abort settles the request
  });
});

/* -------------------------------------------------------------------------- */
/* N6 — 'disconnected' gets a grace period                                    */
/* -------------------------------------------------------------------------- */

describe('WebRtcLiveFeedViewer disconnect handling', () => {
  it('does not tear down on a transient disconnected state that recovers', async (t) => {
    const pc = await setUpEstablishedPeer();
    t.mock.timers.enable({ apis: ['setTimeout'] });

    act(() => {
      pc.setConnectionState('disconnected');
    });
    assert.equal(screen.queryByRole('alert'), null, 'no error on blip');
    assert.equal(deleteCalls().length, 0, 'no teardown on blip');

    act(() => {
      t.mock.timers.tick(4_999);
    });
    assert.equal(screen.queryByRole('alert'), null, 'still within grace');

    act(() => {
      pc.setConnectionState('connected'); // recovers: grace timer cancelled
    });
    act(() => {
      t.mock.timers.tick(60_000);
    });

    assert.equal(screen.queryByRole('alert'), null, 'recovered feed survives');
    assert.equal(deleteCalls().length, 0);
  });

  it('tears down when disconnected outlives the grace period', async (t) => {
    const pc = await setUpEstablishedPeer();
    t.mock.timers.enable({ apis: ['setTimeout'] });

    act(() => {
      pc.setConnectionState('disconnected');
    });
    assert.equal(deleteCalls().length, 0, 'not fatal immediately');

    act(() => {
      t.mock.timers.tick(5_001);
    });

    assert.equal(
      screen.getByRole('alert').textContent,
      'devices.live_feed.connection_lost',
    );
    assert.equal(deleteCalls().length, 1);
  });

  it('still tears down immediately on failed', async () => {
    const pc = await setUpEstablishedPeer();

    act(() => {
      pc.setConnectionState('failed');
    });

    assert.equal(
      screen.getByRole('alert').textContent,
      'devices.live_feed.connection_lost',
    );
    assert.equal(deleteCalls().length, 1);
  });

  it('does not fire a stale grace timer after the user stopped the feed', async (t) => {
    const pc = await setUpEstablishedPeer();
    t.mock.timers.enable({ apis: ['setTimeout'] });

    act(() => {
      pc.setConnectionState('disconnected');
    });
    clickStop(); // must clear the pending grace timer
    assert.equal(deleteCalls().length, 1);

    act(() => {
      t.mock.timers.tick(60_000);
    });

    assert.equal(screen.queryByRole('alert'), null);
    assert.equal(deleteCalls().length, 1, 'grace timer must not double-fire');
  });
});

/* -------------------------------------------------------------------------- */
/* N4 — fresh state per device (key remount at the call site)                 */
/* -------------------------------------------------------------------------- */

describe('WebRtcLiveFeedViewer per-device state', () => {
  it('resets viewer state when remounted with a new key (device switch)', async () => {
    const session = enqueueSession();
    const view = await renderWithProviders(
      <WebRtcLiveFeedViewer key="device-1" deviceId={1} />,
    );

    clickStart();
    await act(async () => {
      session.reject(new Error('boom'));
    });
    await flush();
    assert.equal(
      screen.getByRole('alert').textContent,
      'devices.live_feed.error',
    );

    // The Camera tab keys the viewer by deviceId, so a device switch remounts it.
    view.rerender(<WebRtcLiveFeedViewer key="device-2" deviceId={2} />);

    assert.equal(screen.queryByRole('alert'), null, 'error must not persist');
    assert.ok(
      screen.getByText('devices.live_feed.idle_initial'),
      'fresh device starts from the initial idle state',
    );
    assert.equal(
      deleteCalls().length,
      1,
      'only device 1 error teardown; no spurious DELETE for device 2',
    );
  });
});
