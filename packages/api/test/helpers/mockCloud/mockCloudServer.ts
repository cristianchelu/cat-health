import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { parseArgs } from 'node:util';

import { parseBody, type MockRequest, type Json } from './mockCloud.ts';

const MINUTE = 60_000;

/** The prefix of the routes that switch scenarios; no vendor has such a path. */
export const CONTROL_PREFIX = '/__mock/';

/** The control panel served at `/` to a browser; it reads `PANEL_MODEL_PATH` and posts controls. */
const PANEL_HTML = readFileSync(
  new URL('./panel.html', import.meta.url),
  'utf8',
);

/** Where the panel reads the devices, controls and log it draws. */
const PANEL_MODEL_PATH = '/__panel/model';

/** A parameter the panel asks for before it runs a control. */
export interface ControlParam {
  name: string;
  kind: 'number' | 'text';
  placeholder?: string;
}

/**
 * A scenario switch, given its parameters as strings (a query string or a CLI
 * flag). `run` answers what it did, or `undefined` when it could not.
 */
export interface MockCloudControl {
  label: string;
  /** The parameter naming the device it acts on; the panel offers it on each device's card. */
  device?: string;
  /** An on/off switch, sent as `on=true` or `on=false`. */
  toggle?: boolean;
  /** Whether an account-wide switch is on now, for the panel to draw it. */
  isOn?: () => boolean;
  params?: readonly ControlParam[];
  run(params: URLSearchParams): string | undefined;
}

/** Scenario switches by action name, as the control route and CLI call them. */
export type MockCloudControls = Record<string, MockCloudControl>;

/** A device as the panel draws it. */
export interface PanelDevice {
  /** The value its controls take as their device parameter. */
  id: string;
  name: string;
  model: string;
  /** Whether the account lists it; a removed device is still offered to add back. */
  onAccount: boolean;
  online: boolean;
  /** The sensor fields it reports now, which the panel edits through `fieldsControl`. */
  fields: Json;
  /** Ready-made field changes, such as an empty hopper. */
  presets: ReadonlyArray<{ label: string; fields: Json }>;
  /** The per-device controls that apply to it. */
  actions: readonly string[];
}

/** What the panel needs beyond the controls: the devices, and which controls edit them. */
export interface MockCloudPanel {
  title: string;
  devices(): PanelDevice[];
  /** Takes the device and the fields to lay over its state. */
  fieldsControl: string;
  /** A toggle that puts the device on the account or takes it off. */
  accountControl: string;
  /** A toggle that brings the device online or takes it offline. */
  onlineControl: string;
  /** The variable that points the provider at a mock, which the panel shows with the mock's address. */
  baseUrlEnv: string;
}

/** Timers a scenario starts, all stopped when its server closes. */
export class ControlTimers {
  private readonly repeating = new Map<
    string,
    ReturnType<typeof setInterval>
  >();
  private readonly once = new Set<ReturnType<typeof setTimeout>>();

  /** Runs `run` every `minutes`, replacing what ran under `name`; 0 stops it. */
  every(name: string, minutes: number, run: () => void): void {
    clearInterval(this.repeating.get(name));
    this.repeating.delete(name);
    if (minutes > 0) {
      this.repeating.set(name, setInterval(run, minutes * MINUTE));
    }
  }

  after(minutes: number, run: () => void): void {
    const timer = setTimeout(() => {
      this.once.delete(timer);
      run();
    }, minutes * MINUTE);
    this.once.add(timer);
  }

  stop(): void {
    for (const timer of this.repeating.values()) clearInterval(timer);
    for (const timer of this.once) clearTimeout(timer);
    this.repeating.clear();
    this.once.clear();
  }
}

/** A numeric parameter, or `undefined` when absent. */
export function numberParam(
  params: URLSearchParams,
  key: string,
): number | undefined {
  const raw = params.get(key);
  return raw == null || raw === '' ? undefined : Number(raw);
}

/** `on` unless the parameters say `on=false`. */
export function onParam(params: URLSearchParams): boolean {
  return params.get('on') !== 'false';
}

/** A query value as the JSON it spells (`false`, `12`), or as text. */
export function jsonOrText(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/** Every parameter but `skip`, each read by `jsonOrText`: fields to lay over a state. */
export function fieldParams(params: URLSearchParams, skip: string): Json {
  return Object.fromEntries(
    [...params]
      .filter(([key]) => key !== skip)
      .map(([key, raw]) => [key, jsonOrText(raw)]),
  );
}

/** What a vendor's mock hands the server. */
export interface ServedMockCloud {
  handle(request: MockRequest): Response | undefined;
  /** What the scenarios have changed, answered at `GET /` to anything but a browser. */
  state(): Json;
  controls: MockCloudControls;
  panel: MockCloudPanel;
}

/** How many requests and control results the panel's log keeps. */
const LOG_LINES = 80;

/** A vendor's mock, served under `/<slug>`; the empty slug serves it at the root, as a test's own server does. */
export interface MountedMockCloud {
  slug: string;
  cloud: ServedMockCloud;
}

/** The panel's view of one cloud: its controls without their code, and its devices. */
function panelModel({ slug, cloud }: MountedMockCloud) {
  return {
    slug,
    title: cloud.panel.title,
    baseUrlEnv: cloud.panel.baseUrlEnv,
    fieldsControl: cloud.panel.fieldsControl,
    accountControl: cloud.panel.accountControl,
    onlineControl: cloud.panel.onlineControl,
    controls: Object.entries(cloud.controls).map(([name, control]) => ({
      name,
      label: control.label,
      device: control.device ?? null,
      toggle: control.toggle === true,
      params: control.params ?? [],
    })),
    toggles: Object.fromEntries(
      Object.entries(cloud.controls).flatMap(([name, control]) =>
        control.isOn ? [[name, control.isOn()]] : [],
      ),
    ),
    devices: cloud.panel.devices(),
  };
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

function headersOf(req: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (typeof value === 'string') headers.set(name, value);
    else if (Array.isArray(value)) headers.set(name, value.join(', '));
  }
  return headers;
}

/** The mount a path falls under, and the path within it. */
function mountFor(
  mounts: readonly MountedMockCloud[],
  pathname: string,
): { mount: MountedMockCloud; path: string } | undefined {
  for (const mount of mounts) {
    if (mount.slug === '') return { mount, path: pathname };
    const prefix = `/${mount.slug}`;
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      return { mount, path: pathname.slice(prefix.length) || '/' };
    }
  }
  return undefined;
}

/**
 * Mock clouds over HTTP on 127.0.0.1, all on one port: each vendor's paths
 * answer under `/<slug>`, `POST /<slug>/__mock/<action>?…` switches one of
 * its scenarios, and `GET /` is the control panel in a browser and every
 * cloud's state as JSON otherwise. Port 0 picks a free one.
 */
export async function serveMockClouds(
  mounts: readonly MountedMockCloud[],
  options: {
    port?: number;
    log?: (line: string) => void;
    timers?: ControlTimers;
  } = {},
) {
  const recent: string[] = [];
  const log = (line: string) => {
    recent.unshift(`${new Date().toLocaleTimeString()} ${line}`);
    recent.length = Math.min(recent.length, LOG_LINES);
    options.log?.(line);
  };
  const control = (slug: string, action: string, params: URLSearchParams) =>
    mounts
      .find((mount) => mount.slug === slug)
      ?.cloud.controls[action]?.run(params);
  const states = () =>
    Object.fromEntries(mounts.map(({ slug, cloud }) => [slug, cloud.state()]));

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://mock.invalid');
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    if (req.method === 'HEAD' && url.pathname === '/') {
      res.writeHead(200);
      res.end();
      return;
    }
    if (req.method === 'GET' && url.pathname === '/') {
      if (req.headers.accept?.includes('text/html')) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(PANEL_HTML);
        return;
      }
      const only = mounts.length === 1 ? mounts[0] : undefined;
      send(200, only ? only.cloud.state() : states());
      return;
    }
    if (req.method === 'GET' && url.pathname === PANEL_MODEL_PATH) {
      send(200, { clouds: mounts.map(panelModel), log: recent });
      return;
    }
    if (url.pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }

    const found = mountFor(mounts, url.pathname);
    if (!found) {
      log(`${req.method} ${url.pathname} → no cloud there`);
      send(404, { error: `no mock cloud at ${url.pathname}` });
      return;
    }
    const { mount, path } = found;
    const tag = mount.slug ? `${mount.slug} ` : '';

    if (path.startsWith(CONTROL_PREFIX)) {
      const action = path.slice(CONTROL_PREFIX.length);
      const done = control(mount.slug, action, url.searchParams);
      log(`${tag}control ${action}: ${done ?? 'unknown action'}`);
      send(done ? 200 : 404, {
        done: done ?? null,
        state: mount.cloud.state(),
      });
      return;
    }

    const host = `http://${req.headers.host ?? '127.0.0.1'}`;
    const request: MockRequest = {
      origin: mount.slug ? `${host}/${mount.slug}` : host,
      method: (req.method ?? 'GET').toUpperCase(),
      path,
      query: url.searchParams,
      body: parseBody(await readBody(req)),
      headers: headersOf(req),
    };
    const response = mount.cloud.handle(request);
    if (!response) {
      log(`${tag}${request.method} ${path} → 404`);
      send(404, { error: `no mock ${request.method} ${path}` });
      return;
    }
    const text = await response.text();
    log(`${tag}${request.method} ${path} → ${text.slice(0, 80)}`);
    res.writeHead(response.status, {
      'content-type': response.headers.get('content-type') ?? 'text/plain',
    });
    res.end(text);
  });

  await new Promise<void>((resolve) =>
    server.listen(options.port ?? 0, '127.0.0.1', resolve),
  );
  const address: AddressInfo | string | null = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  return {
    url: `http://127.0.0.1:${port}`,
    control,
    close: async () => {
      options.timers?.stop();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** One vendor's mock on a server of its own, at the root: what a test points its provider at. */
export async function serveMockCloud(
  cloud: ServedMockCloud,
  options: { port?: number; timers?: ControlTimers } = {},
) {
  const server = await serveMockClouds([{ slug: '', cloud }], options);
  return {
    url: server.url,
    control: (action: string, params: URLSearchParams) =>
      server.control('', action, params),
    close: server.close,
  };
}

/** A command-line flag that runs one of a vendor's controls at start. */
export type MockCloudFlag =
  | { type: 'string'; action: string; param: string }
  | { type: 'boolean'; action: string };

/** A vendor the dev server can start: where it mounts, how it is built, and its start flags. */
export interface MockCloudVendor {
  slug: string;
  create: (timers: ControlTimers) => ServedMockCloud;
  flags: Record<string, MockCloudFlag>;
}

/**
 * Starts every vendor's mock on one port from the command line: `--port`,
 * plus each vendor flag as `--<slug>-<flag>`, which runs that control at
 * start. A string flag's value goes to the control as the parameter `param`
 * names.
 */
export async function runMockCloudServers(options: {
  defaultPort: number;
  vendors: readonly MockCloudVendor[];
}): Promise<void> {
  const flagOptions = Object.fromEntries(
    options.vendors.flatMap((vendor) =>
      Object.entries(vendor.flags).map(([flag, spec]) => [
        `${vendor.slug}-${flag}`,
        { type: spec.type },
      ]),
    ),
  );
  const { values: parsed } = parseArgs({
    options: {
      port: { type: 'string', default: String(options.defaultPort) },
      ...flagOptions,
    },
  });
  const values: Record<string, unknown> = parsed;

  const timers = new ControlTimers();
  const built = options.vendors.map((vendor) => ({
    vendor,
    cloud: vendor.create(timers),
  }));
  const server = await serveMockClouds(
    built.map(({ vendor, cloud }) => ({ slug: vendor.slug, cloud })),
    {
      port: Number(parsed.port),
      log: (line) => console.log(`[mock-clouds] ${line}`),
      timers,
    },
  );

  for (const { vendor, cloud } of built) {
    const prefix = `[${vendor.slug}]`;
    for (const [flag, spec] of Object.entries(vendor.flags)) {
      const value = values[`${vendor.slug}-${flag}`];
      if (value === undefined || value === false) continue;
      const params = new URLSearchParams(
        spec.type === 'string' && typeof value === 'string'
          ? { [spec.param]: value }
          : {},
      );
      console.log(
        `${prefix} ${server.control(vendor.slug, spec.action, params)}`,
      );
    }
    console.log(
      `${prefix} ${cloud.panel.baseUrlEnv}=${server.url}/${vendor.slug}`,
    );
    console.log(
      `${prefix} devices: ${cloud.panel
        .devices()
        .map((device) => device.id)
        .join(', ')}`,
    );
  }
  console.log(`[mock-clouds] control panel on ${server.url}`);

  const shutdown = () => {
    void server.close().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
