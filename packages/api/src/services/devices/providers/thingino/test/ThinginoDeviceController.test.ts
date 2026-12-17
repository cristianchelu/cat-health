import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { Device, ProviderDeps } from '../../../types.ts';
import {
  ThinginoHttpClient,
  ThinginoHttpError,
} from '../ThinginoHttpClient.ts';
import { ThinginoLayoutError } from '../thinginoLayout.ts';
import { ThinginoDeviceController } from '../ThinginoDeviceController.ts';

const device: Device = {
  id: 7,
  provider_account_id: 1,
  external_id: 'littercam.local',
  name: 'Littercam',
  type: 'camera',
  config: {
    origin: 'http://camera.local',
    token: 'secret-token',
  },
  enabled: 1,
  last_seen: null,
  status: 'unknown',
  created_at: 0,
  updated_at: 0,
};

const quietLogger = { warn() {}, info() {}, error() {} };

const deps = {
  logger: quietLogger,
  presence: {
    reportOnline() {},
    reportOffline() {},
    recordActivity() {},
  },
  mediaManager: {
    createPendingMedia: async () => ({
      path: '/tmp/clip.mp4',
      cleanup: async () => {},
    }),
  },
} as unknown as ProviderDeps;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const RECORD_TOOL_REDIRECT = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=/"><title>Redirecting...</title></head><body></body></html>`;

function agentConfigResponse(
  storage: Record<string, unknown> | null = {},
  backend = 'prudynt',
): Response {
  return jsonResponse({
    storage:
      storage === null
        ? undefined
        : {
            autostart: false,
            channel: 0,
            device_path: '%hostname',
            duration: 60,
            filename: '%Y/%m/%d/%H-%M-%S',
            mount: '/mnt/mmcblk0p1',
            ...storage,
          },
    backend: { name: backend },
  });
}

function runtimeAllResponse(overrides: Record<string, unknown> = {}): Response {
  return jsonResponse({
    storage: {
      used_kib: 94,
      total_kib: 100,
      record_root: '/mnt/mmcblk0p1/littercam',
    },
    recording: { active: false, configured_autostart: false },
    ...overrides,
  });
}

function recordToolResponse(
  video: Record<string, unknown> = {},
  mounts: string[] = ['/mnt/mmcblk0p1'],
): Response {
  return jsonResponse({
    ok: true,
    data: {
      video: {
        autostart: false,
        channel: 0,
        device_path: '%hostname',
        duration: 60,
        filename: '%Y/%m/%d/%H-%M-%S',
        mount: '',
        ...video,
      },
      mounts,
    },
  });
}

function defaultAgentJson(url: URL): Response {
  if (url.pathname === '/index.html') return new Response('<html></html>');
  if (url.pathname.endsWith('/config')) return agentConfigResponse();
  if (url.pathname.endsWith('/runtime/all')) return runtimeAllResponse();
  if (url.pathname.endsWith('/runtime/storage')) {
    return jsonResponse({ used_kib: 94, total_kib: 100 });
  }
  if (url.pathname.endsWith('/runtime/recording')) {
    return jsonResponse({ active: false });
  }
  if (url.pathname.endsWith('/x/tool-record.cgi')) {
    return new Response(RECORD_TOOL_REDIRECT, {
      status: 200,
      headers: { 'content-type': 'text/html' },
    });
  }
  throw new Error(`unexpected ${url.pathname}`);
}

describe('ThinginoDeviceController', () => {
  it('rejects fetchRecording when the camera is not on the default path', async () => {
    const client = new ThinginoHttpClient(
      'http://camera.local',
      'secret-token',
      async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/device')) {
          return jsonResponse({ hostname: 'littercam' });
        }
        if (url.pathname.endsWith('/config')) {
          return agentConfigResponse({
            filename: '%f',
            device_path: 'custom',
            mount: '/mnt/mmcblk0p1',
          });
        }
        throw new Error(`unexpected ${url.pathname}`);
      },
    );
    const controller = new ThinginoDeviceController(device, deps, client);

    await assert.rejects(
      () =>
        controller.fetchRecording({
          startTime: new Date(2026, 5, 11, 1, 50, 0),
          endTime: new Date(2026, 5, 11, 1, 55, 0),
          eventType: 'litterbox_use',
        }),
      ThinginoLayoutError,
    );
  });

  it('connects using agent config and runtime/all without the record tool', async () => {
    let recordToolGets = 0;
    const client = new ThinginoHttpClient(
      'http://camera.local',
      'secret-token',
      async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/device')) {
          return jsonResponse({ hostname: 'littercam' });
        }
        if (url.pathname.endsWith('/x/tool-record.cgi')) {
          recordToolGets += 1;
          return new Response(RECORD_TOOL_REDIRECT, {
            status: 200,
            headers: { 'content-type': 'text/html' },
          });
        }
        return defaultAgentJson(url);
      },
    );
    const controller = new ThinginoDeviceController(device, deps, client);
    await controller.connect();
    const signals = controller.getSignals();
    const storage = signals.find((signal) => signal.key === 'storage');
    const recording = signals.find((signal) => signal.key === 'recording');
    assert.equal(storage?.value.kind, 'percent');
    assert.equal(
      storage?.value.kind === 'percent' ? storage.value.value : null,
      94,
    );
    assert.equal(recording?.value.kind, 'text');
    assert.equal(
      recording?.value.kind === 'text' ? recording.value.key : null,
      'devices.signals.values.recording_off',
    );
    assert.equal(recordToolGets, 0);
    await controller.disconnect();
  });

  it('falls back to the record tool when agent config has no storage', async () => {
    const listed: string[] = [];
    const client = new ThinginoHttpClient(
      'http://camera.local',
      'secret-token',
      async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/device')) {
          return jsonResponse({ hostname: 'littercam' });
        }
        if (url.pathname.endsWith('/config')) {
          return jsonResponse({ backend: { name: 'prudynt' } });
        }
        if (url.pathname.endsWith('/x/tool-record.cgi')) {
          return recordToolResponse({ mount: '/mnt/mmcblk0p1' });
        }
        if (url.pathname.endsWith('/x/tool-file-manager.cgi')) {
          listed.push(url.searchParams.get('cd') ?? '');
          return jsonResponse({ entries: [] });
        }
        throw new Error(`unexpected ${url.pathname}`);
      },
    );
    const controller = new ThinginoDeviceController(device, deps, client);
    await assert.rejects(
      () =>
        controller.fetchRecording({
          startTime: new Date(2026, 6, 18, 17, 20, 0),
          endTime: new Date(2026, 6, 18, 17, 25, 0),
          eventType: 'litterbox_use',
        }),
      /No recording files found/,
    );
    assert.deepEqual(listed, ['/mnt/mmcblk0p1/littercam/2026/07/18']);
  });

  it('lists Prudynt day directories for fetchRecording', async () => {
    const listed: string[] = [];
    const client = new ThinginoHttpClient(
      'http://camera.local',
      'secret-token',
      async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/device')) {
          return jsonResponse({ hostname: 'littercam' });
        }
        if (url.pathname.endsWith('/config')) return agentConfigResponse();
        if (url.pathname.endsWith('/x/tool-file-manager.cgi')) {
          listed.push(url.searchParams.get('cd') ?? '');
          return jsonResponse({ entries: [] });
        }
        throw new Error(`unexpected ${url.pathname}`);
      },
    );
    const controller = new ThinginoDeviceController(device, deps, client);
    await assert.rejects(
      () =>
        controller.fetchRecording({
          startTime: new Date(2026, 6, 18, 17, 20, 0),
          endTime: new Date(2026, 6, 18, 17, 25, 0),
          eventType: 'litterbox_use',
        }),
      /No recording files found/,
    );
    assert.deepEqual(listed, ['/mnt/mmcblk0p1/littercam/2026/07/18']);
  });

  it('lists Raptor day directories from an absolute record root', async () => {
    const listed: string[] = [];
    const client = new ThinginoHttpClient(
      'http://camera.local',
      'secret-token',
      async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/device')) {
          return jsonResponse({ hostname: 'catcam' });
        }
        if (url.pathname.endsWith('/config')) {
          return agentConfigResponse(
            {
              autostart: true,
              device_path: '/mnt/mmcblk0p1/raptor',
              duration: 60,
              filename: null,
              mount: '/mnt/mmcblk0p1',
            },
            'raptor',
          );
        }
        if (url.pathname.endsWith('/x/tool-file-manager.cgi')) {
          listed.push(url.searchParams.get('cd') ?? '');
          return jsonResponse({ entries: [] });
        }
        throw new Error(`unexpected ${url.pathname}`);
      },
    );
    const controller = new ThinginoDeviceController(device, deps, client);
    await assert.rejects(
      () =>
        controller.fetchRecording({
          startTime: new Date(2026, 8, 7, 17, 20, 0),
          endTime: new Date(2026, 8, 7, 17, 25, 0),
          eventType: 'litterbox_use',
        }),
      /No recording files found/,
    );
    assert.deepEqual(listed, ['/mnt/mmcblk0p1/raptor/2026-09-07']);
  });

  it('uses mounts[0] when the record-tool video.mount is empty', async () => {
    const listed: string[] = [];
    const client = new ThinginoHttpClient(
      'http://camera.local',
      'secret-token',
      async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/device')) {
          return jsonResponse({ hostname: 'littercam' });
        }
        if (url.pathname.endsWith('/config')) {
          return jsonResponse({ backend: { name: 'prudynt' } });
        }
        if (url.pathname.endsWith('/x/tool-record.cgi')) {
          return recordToolResponse({ mount: '' });
        }
        if (url.pathname.endsWith('/x/tool-file-manager.cgi')) {
          listed.push(url.searchParams.get('cd') ?? '');
          return jsonResponse({ entries: [] });
        }
        throw new Error(`unexpected ${url.pathname}`);
      },
    );
    const controller = new ThinginoDeviceController(device, deps, client);
    await assert.rejects(
      () =>
        controller.fetchRecording({
          startTime: new Date(2026, 6, 18, 17, 20, 0),
          endTime: new Date(2026, 6, 18, 17, 25, 0),
          eventType: 'litterbox_use',
        }),
      /No recording files found/,
    );
    assert.deepEqual(listed, ['/mnt/mmcblk0p1/littercam/2026/07/18']);
  });

  it('surfaces file-manager auth failures instead of pretending the directory is empty', async () => {
    const client = new ThinginoHttpClient(
      'http://camera.local',
      'secret-token',
      async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/device')) {
          return jsonResponse({ hostname: 'littercam' });
        }
        if (url.pathname.endsWith('/config')) return agentConfigResponse();
        if (url.pathname.endsWith('/x/tool-file-manager.cgi')) {
          return new Response('nope', { status: 401 });
        }
        throw new Error(`unexpected ${url.pathname}`);
      },
    );
    const controller = new ThinginoDeviceController(device, deps, client);
    await assert.rejects(
      () =>
        controller.fetchRecording({
          startTime: new Date(2026, 6, 18, 17, 20, 0),
          endTime: new Date(2026, 6, 18, 17, 25, 0),
          eventType: 'litterbox_use',
        }),
      ThinginoHttpError,
    );
  });

  it('rejects an empty JPEG snapshot after trying both CGI paths', async () => {
    const paths: string[] = [];
    const client = new ThinginoHttpClient(
      'http://camera.local',
      'secret-token',
      async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('.jpg')) paths.push(url.pathname);
        return new Response(Buffer.alloc(0), {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        });
      },
    );
    const controller = new ThinginoDeviceController(device, deps, client);
    await assert.rejects(
      () => controller.getSnapshotBuffer(),
      /Camera snapshot was empty/,
    );
    assert.deepEqual(paths, ['/x/ch0.jpg', '/x/dl0.jpg']);
  });

  it('falls back to dl0.jpg when ch0.jpg is empty', async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const client = new ThinginoHttpClient(
      'http://camera.local',
      'secret-token',
      async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/x/ch0.jpg')) {
          return new Response(Buffer.alloc(0), {
            status: 200,
            headers: { 'content-type': 'image/jpeg' },
          });
        }
        if (url.pathname.endsWith('/x/dl0.jpg')) {
          return new Response(jpeg, {
            status: 200,
            headers: { 'content-type': 'image/jpeg' },
          });
        }
        throw new Error(`unexpected ${url.pathname}`);
      },
    );
    const controller = new ThinginoDeviceController(device, deps, client);
    const buffer = await controller.getSnapshotBuffer();
    assert.equal(buffer.equals(jpeg), true);
  });

  it('falls back to dl0.jpg when ch0.jpg returns 503', async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const client = new ThinginoHttpClient(
      'http://camera.local',
      'secret-token',
      async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/x/ch0.jpg')) {
          return new Response('', { status: 503 });
        }
        if (url.pathname.endsWith('/x/dl0.jpg')) {
          return new Response(jpeg, {
            status: 200,
            headers: { 'content-type': 'image/jpeg' },
          });
        }
        throw new Error(`unexpected ${url.pathname}`);
      },
    );
    const controller = new ThinginoDeviceController(device, deps, client);
    const buffer = await controller.getSnapshotBuffer();
    assert.equal(buffer.equals(jpeg), true);
  });

  it('marks the camera offline after two missed heartbeats', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const offline: number[] = [];
    const online: number[] = [];
    let reachGets = 0;
    const client = new ThinginoHttpClient(
      'http://camera.local',
      'secret-token',
      async (input) => {
        const url = new URL(String(input));
        if (url.pathname === '/index.html') {
          reachGets += 1;
          throw new TypeError('fetch failed');
        }
        if (url.pathname.endsWith('/device')) {
          return jsonResponse({ hostname: 'littercam' });
        }
        return defaultAgentJson(url);
      },
    );
    const controller = new ThinginoDeviceController(
      device,
      {
        ...deps,
        presence: {
          reportOnline(id: number) {
            online.push(id);
          },
          reportOffline(id: number) {
            offline.push(id);
          },
          recordActivity() {},
        },
      } as unknown as ProviderDeps,
      client,
    );
    await controller.connect();
    assert.equal(controller.getStatus(), 'online');

    t.mock.timers.tick(10_000);
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(10_000);
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(reachGets, 2);
    assert.equal(controller.getStatus(), 'offline');
    assert.deepEqual(offline, [7]);
    assert.deepEqual(online, [7]);
    await controller.disconnect();
  });

  it('counts any HTTP answer to the heartbeat as reachable', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const client = new ThinginoHttpClient(
      'http://camera.local',
      'secret-token',
      async (input) => {
        const url = new URL(String(input));
        if (url.pathname === '/index.html') {
          return new Response('missing', { status: 404 });
        }
        if (url.pathname.endsWith('/device')) {
          return jsonResponse({ hostname: 'littercam' });
        }
        return defaultAgentJson(url);
      },
    );
    const controller = new ThinginoDeviceController(device, deps, client);
    await controller.connect();

    for (let i = 0; i < 3; i++) {
      t.mock.timers.tick(10_000);
      await new Promise((resolve) => setImmediate(resolve));
    }

    assert.equal(controller.getStatus(), 'online');
    await controller.disconnect();
  });

  it('delays the heartbeat when the camera was reached recently', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let reachGets = 0;
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const client = new ThinginoHttpClient(
      'http://camera.local',
      'secret-token',
      async (input) => {
        const url = new URL(String(input));
        if (url.pathname === '/index.html') {
          reachGets += 1;
          return new Response('<html></html>');
        }
        if (url.pathname.endsWith('/device')) {
          return jsonResponse({ hostname: 'littercam' });
        }
        if (url.pathname.endsWith('/x/ch0.jpg')) {
          return new Response(jpeg, {
            status: 200,
            headers: { 'content-type': 'image/jpeg' },
          });
        }
        return defaultAgentJson(url);
      },
    );
    const controller = new ThinginoDeviceController(device, deps, client);
    await controller.connect();

    t.mock.timers.tick(9_000);
    await controller.getSnapshotBuffer();
    t.mock.timers.tick(9_000);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(reachGets, 0);

    t.mock.timers.tick(10_000);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(reachGets, 1);
    await controller.disconnect();
  });

  it('refreshes storage when a missed camera comes back', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let reachable = true;
    let usedKib = 94;
    const client = new ThinginoHttpClient(
      'http://camera.local',
      'secret-token',
      async (input) => {
        const url = new URL(String(input));
        if (!reachable) throw new TypeError('fetch failed');
        if (url.pathname.endsWith('/device')) {
          return jsonResponse({ hostname: 'littercam' });
        }
        if (url.pathname.endsWith('/runtime/all')) {
          return runtimeAllResponse({
            storage: {
              used_kib: usedKib,
              total_kib: 100,
              record_root: '/mnt/mmcblk0p1/littercam',
            },
          });
        }
        return defaultAgentJson(url);
      },
    );
    const controller = new ThinginoDeviceController(device, deps, client);
    await controller.connect();
    assert.equal(controller.getStatus(), 'online');

    reachable = false;
    t.mock.timers.tick(10_000);
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(10_000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(controller.getStatus(), 'offline');

    reachable = true;
    usedKib = 50;
    t.mock.timers.tick(10_000);
    for (let i = 0; i < 20; i++) {
      await new Promise((resolve) => setImmediate(resolve));
    }

    assert.equal(controller.getStatus(), 'online');
    const storage = controller
      .getSignals()
      .find((signal) => signal.key === 'storage');
    assert.equal(storage?.value.kind, 'percent');
    assert.equal(
      storage?.value.kind === 'percent' ? storage.value.value : null,
      50,
    );
    await controller.disconnect();
  });

  describe('when the streamer stops while the agent still answers', () => {
    const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

    // What the agent reports once the streamer process has died: the recorder
    // block keeps its last state, the streamer flags drop to false.
    const STREAMER_DOWN = {
      recording: { active: true, configured_autostart: true },
      system: { streamer_running: false },
      services: { streaming: { running: false, healthy: false } },
    };
    const STREAMER_UP = {
      recording: { active: true, configured_autostart: true },
      system: { streamer_running: true },
      services: { streaming: { running: true, healthy: true } },
    };

    function emptyJpeg(): Response {
      return new Response(Buffer.alloc(0), {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      });
    }

    function cameraClient(state: {
      runtime: Record<string, unknown>;
      snapshot: () => Response;
      agentRequests?: string[];
      requests?: string[];
    }): ThinginoHttpClient {
      return new ThinginoHttpClient(
        'http://camera.local',
        'secret-token',
        async (input) => {
          const url = new URL(String(input));
          state.requests?.push(url.pathname);
          if (url.pathname.startsWith('/x/agent.cgi/')) {
            state.agentRequests?.push(url.pathname.split('/v1/')[1] ?? '');
          }
          if (url.pathname.endsWith('/device')) {
            return jsonResponse({ hostname: 'littercam' });
          }
          if (url.pathname.endsWith('/runtime/all')) {
            return runtimeAllResponse(state.runtime);
          }
          if (url.pathname.endsWith('.jpg')) return state.snapshot();
          if (url.pathname.endsWith('/x/tool-file-manager.cgi')) {
            return jsonResponse({ entries: [] });
          }
          return defaultAgentJson(url);
        },
      );
    }

    async function settle(): Promise<void> {
      for (let i = 0; i < 20; i++) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    function signal(controller: ThinginoDeviceController, key: string) {
      return controller.getSignals().find((s) => s.key === key);
    }

    it('stays online and raises a video fault', async () => {
      const controller = new ThinginoDeviceController(
        device,
        deps,
        cameraClient({ runtime: STREAMER_DOWN, snapshot: emptyJpeg }),
      );
      await controller.connect();

      assert.equal(controller.getStatus(), 'online');
      assert.deepEqual(signal(controller, 'video_fault')?.value, {
        kind: 'fault',
        active: true,
      });
      await controller.disconnect();
    });

    it('does not claim to be recording', async () => {
      const controller = new ThinginoDeviceController(
        device,
        deps,
        cameraClient({ runtime: STREAMER_DOWN, snapshot: emptyJpeg }),
      );
      await controller.connect();

      assert.deepEqual(signal(controller, 'recording')?.value, {
        kind: 'none',
      });
      await controller.disconnect();
    });

    it('raises no video fault while the streamer runs', async () => {
      const controller = new ThinginoDeviceController(
        device,
        deps,
        cameraClient({
          runtime: STREAMER_UP,
          snapshot: () => new Response(JPEG),
        }),
      );
      await controller.connect();

      assert.equal(signal(controller, 'video_fault'), undefined);
      await controller.disconnect();
    });

    it('reads the agent on the next heartbeat after an empty snapshot and names the cause', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const state = { runtime: STREAMER_UP, snapshot: emptyJpeg };
      const controller = new ThinginoDeviceController(
        device,
        deps,
        cameraClient(state),
      );
      await controller.connect();
      state.runtime = STREAMER_DOWN;

      await assert.rejects(
        () => controller.getSnapshotBuffer(),
        /Camera snapshot was empty/,
      );
      t.mock.timers.tick(10_000);
      await settle();
      await assert.rejects(
        () => controller.getSnapshotBuffer(),
        /video streamer is not running/,
      );
      assert.equal(signal(controller, 'video_fault')?.value.kind, 'fault');
      await controller.disconnect();
    });

    it('notices the streamer stopping between quiet heartbeats', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const state = { runtime: STREAMER_UP, snapshot: emptyJpeg };
      const controller = new ThinginoDeviceController(
        device,
        deps,
        cameraClient(state),
      );
      await controller.connect();
      state.runtime = STREAMER_DOWN;

      for (let i = 0; i < 7; i++) {
        t.mock.timers.tick(10_000);
        await settle();
      }

      assert.equal(signal(controller, 'video_fault')?.value.kind, 'fault');
      await controller.disconnect();
    });

    it('treats a run of empty snapshots as a fault when the agent does not say', async () => {
      const controller = new ThinginoDeviceController(
        device,
        deps,
        cameraClient({ runtime: {}, snapshot: emptyJpeg }),
      );
      await controller.connect();

      for (let i = 0; i < 3; i++) {
        await controller.getSnapshotBuffer().catch(() => {});
        await settle();
      }

      assert.equal(signal(controller, 'video_fault')?.value.kind, 'fault');
      await controller.disconnect();
    });

    it('clears the fault when a frame arrives', async () => {
      const state = { runtime: STREAMER_DOWN, snapshot: emptyJpeg };
      const controller = new ThinginoDeviceController(
        device,
        deps,
        cameraClient(state),
      );
      await controller.connect();
      state.snapshot = () => new Response(JPEG);

      await controller.getSnapshotBuffer();

      assert.equal(signal(controller, 'video_fault'), undefined);
      await controller.disconnect();
    });

    it('logs the fault once, and once again when it clears', async () => {
      const warned: string[] = [];
      const informed: string[] = [];
      const state = { runtime: STREAMER_DOWN, snapshot: emptyJpeg };
      const controller = new ThinginoDeviceController(
        device,
        {
          ...deps,
          logger: {
            warn: (line: string) => warned.push(line),
            info: (line: string) => informed.push(line),
          },
        } as unknown as ProviderDeps,
        cameraClient(state),
      );
      await controller.connect();
      for (let i = 0; i < 5; i++) {
        await controller.getSnapshotBuffer().catch(() => {});
        await settle();
      }
      state.snapshot = () => new Response(JPEG);
      await controller.getSnapshotBuffer();
      await controller.getSnapshotBuffer();

      assert.equal(warned.length, 1);
      assert.equal(informed.length, 1);
      await controller.disconnect();
    });

    it('says why a recording has no files', async () => {
      const controller = new ThinginoDeviceController(
        device,
        deps,
        cameraClient({ runtime: STREAMER_DOWN, snapshot: emptyJpeg }),
      );
      await controller.connect();

      await assert.rejects(
        () =>
          controller.fetchRecording({
            startTime: new Date(2026, 6, 18, 17, 20, 0),
            endTime: new Date(2026, 6, 18, 17, 25, 0),
            eventType: 'litterbox_use',
          }),
        /No recording files found.*video streamer is not running/,
      );
      await controller.disconnect();
    });

    async function beats(
      t: { mock: { timers: { tick(ms: number): void } } },
      count: number,
      requests: string[],
    ): Promise<string[][]> {
      const perBeat: string[][] = [];
      for (let i = 0; i < count; i++) {
        requests.length = 0;
        t.mock.timers.tick(10_000);
        await settle();
        perBeat.push([...requests]);
      }
      return perBeat;
    }

    it('checks reachability with the static page between probes', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const requests: string[] = [];
      const controller = new ThinginoDeviceController(
        device,
        deps,
        cameraClient({
          runtime: STREAMER_UP,
          snapshot: () => new Response(JPEG),
          requests,
        }),
      );
      await controller.connect();

      const perBeat = await beats(t, 5, requests);

      assert.deepEqual(perBeat, Array(5).fill(['/index.html']));
      await controller.disconnect();
    });

    it('probes the sub stream when no frame arrived for a minute', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const requests: string[] = [];
      const controller = new ThinginoDeviceController(
        device,
        deps,
        cameraClient({
          runtime: STREAMER_UP,
          snapshot: () => new Response(JPEG),
          requests,
        }),
      );
      await controller.connect();

      const perBeat = await beats(t, 6, requests);

      assert.deepEqual(perBeat.at(-1), ['/x/ch1.jpg']);
      await controller.disconnect();
    });

    it('skips the probe while snapshots keep arriving', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const requests: string[] = [];
      const controller = new ThinginoDeviceController(
        device,
        deps,
        cameraClient({
          runtime: STREAMER_UP,
          snapshot: () => new Response(JPEG),
          requests,
        }),
      );
      await controller.connect();

      const probed: string[] = [];
      for (let i = 0; i < 12; i++) {
        await controller.getSnapshotBuffer();
        requests.length = 0;
        t.mock.timers.tick(10_000);
        await settle();
        probed.push(...requests.filter((path) => path === '/x/ch1.jpg'));
      }

      assert.deepEqual(probed, []);
      await controller.disconnect();
    });

    it('reaches the agent once in ten minutes while the video is fine', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const agentRequests: string[] = [];
      const controller = new ThinginoDeviceController(
        device,
        deps,
        cameraClient({
          runtime: STREAMER_UP,
          snapshot: () => new Response(JPEG),
          agentRequests,
        }),
      );
      await controller.connect();
      agentRequests.length = 0;

      await beats(t, 60, []);

      assert.deepEqual(agentRequests, ['runtime/all']);
      await controller.disconnect();
    });

    it('asks the agent on the beat after an empty probe', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const agentRequests: string[] = [];
      const controller = new ThinginoDeviceController(
        device,
        deps,
        cameraClient({
          runtime: STREAMER_UP,
          snapshot: emptyJpeg,
          agentRequests,
        }),
      );
      await controller.connect();

      const perBeat = await beats(t, 7, agentRequests);

      assert.deepEqual(perBeat.at(-1), ['runtime/all']);
      await controller.disconnect();
    });

    it('raises a fault from probes the streamer answers with 503', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const controller = new ThinginoDeviceController(
        device,
        deps,
        cameraClient({
          runtime: {},
          snapshot: () => new Response('', { status: 503 }),
        }),
      );
      await controller.connect();

      await beats(t, 3 * 6, []);

      assert.equal(signal(controller, 'video_fault')?.value.kind, 'fault');
      await controller.disconnect();
    });

    it('probes the video every 30 seconds while faulted, without the agent', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const requests: string[] = [];
      const agentRequests: string[] = [];
      const controller = new ThinginoDeviceController(
        device,
        deps,
        cameraClient({
          runtime: STREAMER_DOWN,
          snapshot: emptyJpeg,
          requests,
          agentRequests,
        }),
      );
      await controller.connect();
      requests.length = 0;
      agentRequests.length = 0;

      t.mock.timers.tick(29_000);
      await settle();
      assert.deepEqual(requests, []);

      t.mock.timers.tick(1_000);
      await settle();
      assert.equal(requests[0], '/x/ch1.jpg');
      assert.deepEqual(agentRequests, []);
      await controller.disconnect();
    });

    it('clears the fault when a probe brings back a frame', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const state = { runtime: STREAMER_DOWN, snapshot: emptyJpeg };
      const controller = new ThinginoDeviceController(
        device,
        deps,
        cameraClient(state),
      );
      await controller.connect();
      state.snapshot = () => new Response(JPEG);

      t.mock.timers.tick(30_000);
      await settle();

      assert.equal(signal(controller, 'video_fault'), undefined);
      await controller.disconnect();
    });
  });

  describe('Raptor hour directories', () => {
    const ROOT = '/mnt/mmcblk0p1/raptor';
    const DAY = `${ROOT}/2026-09-07`;
    const CONFIG_PATH = '/etc/raptor.conf';

    // A front camera with a paired rear track (`_R`) and one-minute segments,
    // laid out the way rmr writes hour directories.
    const TREE: Record<string, string[]> = {
      [DAY]: ['16', '17', 'clips'],
      [`${DAY}/16`]: ['16-58-00.mp4', '16-59-00.mp4', '16-59-00_R.mp4'],
      [`${DAY}/17`]: [
        '17-00-00.mp4',
        '17-00-00_R.mp4',
        '17-01-00.mp4',
        '17-02-00.mp4',
      ],
    };
    const FLAT_TREE: Record<string, string[]> = {
      [DAY]: ['16-59-00.mp4', '17-00-00.mp4', '17-01-00.mp4', '17', 'clips'],
    };

    function raptorCamera(
      conf: string,
      tree: Record<string, string[]>,
    ): { client: ThinginoHttpClient; listed: string[]; fetched: string[] } {
      const listed: string[] = [];
      const fetched: string[] = [];
      const client = new ThinginoHttpClient(
        'http://camera.local',
        'secret-token',
        async (input) => {
          const url = new URL(String(input));
          if (url.pathname.endsWith('/device')) {
            return jsonResponse({ hostname: 'catcam' });
          }
          if (url.pathname.endsWith('/config')) {
            return jsonResponse({
              storage: { device_path: ROOT, mount: '/mnt/mmcblk0p1' },
              backend: { name: 'raptor', raw: { config_path: CONFIG_PATH } },
            });
          }
          if (url.pathname.endsWith('/x/tool-file-manager.cgi')) {
            const dl = url.searchParams.get('dl');
            if (dl === CONFIG_PATH) return new Response(conf);
            if (dl) {
              fetched.push(dl);
              return new Response('not really an mp4');
            }
            const dir = url.searchParams.get('cd') ?? '';
            listed.push(dir);
            const names = tree[dir];
            if (!names) return new Response('', { status: 404 });
            return jsonResponse({ entries: names.map((name) => ({ name })) });
          }
          throw new Error(`unexpected ${url.pathname}`);
        },
      );
      return { client, listed, fetched };
    }

    // The segments are fake bytes, so stitching fails once every segment
    // the window needs has been downloaded.
    async function fetchWindow(client: ThinginoHttpClient): Promise<void> {
      const controller = new ThinginoDeviceController(device, deps, client);
      await controller
        .fetchRecording({
          startTime: new Date(2026, 8, 7, 17, 0, 30),
          endTime: new Date(2026, 8, 7, 17, 1, 30),
          eventType: 'litterbox_use',
        })
        .catch(() => {});
    }

    const ONE_MINUTE = '[recording]\nsegment_seconds = 60\n';

    it('finds hour directories in the day when hour_dirs is not set', async () => {
      const camera = raptorCamera(ONE_MINUTE, TREE);
      await fetchWindow(camera.client);
      assert.deepEqual(camera.listed, [DAY, `${DAY}/16`, `${DAY}/17`]);
    });

    it('stitches a window across an hour boundary from the main track', async () => {
      const camera = raptorCamera(ONE_MINUTE, TREE);
      await fetchWindow(camera.client);
      assert.deepEqual(camera.fetched, [
        `${DAY}/16/16-59-00.mp4`,
        `${DAY}/17/17-00-00.mp4`,
        `${DAY}/17/17-01-00.mp4`,
      ]);
    });

    it('goes straight to the hour directories when hour_dirs = true', async () => {
      const camera = raptorCamera(`${ONE_MINUTE}hour_dirs = true\n`, TREE);
      await fetchWindow(camera.client);
      assert.deepEqual(camera.listed, [`${DAY}/16`, `${DAY}/17`]);
    });

    it('reads the flat day alone when hour_dirs = false', async () => {
      const camera = raptorCamera(
        `${ONE_MINUTE}hour_dirs = false\n`,
        FLAT_TREE,
      );
      await fetchWindow(camera.client);
      assert.deepEqual(camera.listed, [DAY]);
      assert.deepEqual(camera.fetched, [
        `${DAY}/16-59-00.mp4`,
        `${DAY}/17-00-00.mp4`,
        `${DAY}/17-01-00.mp4`,
      ]);
    });

    it('reads a flat day from a build that has no hour_dirs', async () => {
      const camera = raptorCamera(ONE_MINUTE, {
        [DAY]: ['16-59-00.mp4', '17-00-00.mp4', '17-01-00.mp4', 'clips'],
      });
      await fetchWindow(camera.client);
      assert.deepEqual(camera.fetched, [
        `${DAY}/16-59-00.mp4`,
        `${DAY}/17-00-00.mp4`,
        `${DAY}/17-01-00.mp4`,
      ]);
    });
  });
});
