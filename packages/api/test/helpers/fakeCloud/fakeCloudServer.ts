import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { parseArgs } from 'node:util';

import { parseBody, type FakeRequest, type Json } from './fakeCloud.ts';

const MINUTE = 60_000;

/** The prefix of the routes that switch scenarios; no vendor has such a path. */
export const CONTROL_PREFIX = '/__replay/';

/**
 * Scenario switches by action name, given their parameters as strings (a
 * query string or a CLI flag). Each answers what it did, or `undefined` when
 * it could not.
 */
export type FakeCloudControls = Record<
  string,
  (params: URLSearchParams) => string | undefined
>;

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

/** What a vendor's fake hands the server. */
export interface ServedFakeCloud {
  handle(request: FakeRequest): Response | undefined;
  /** What the scenarios have changed, shown at `GET /`. */
  state(): Json;
  controls: FakeCloudControls;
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

/**
 * A fake cloud over HTTP on 127.0.0.1: the vendor's paths answer from its
 * routes, `POST /__replay/<action>?…` switches a scenario, `GET /` shows the
 * state. Port 0 picks a free one.
 */
export async function serveFakeCloud(
  cloud: ServedFakeCloud,
  options: {
    port?: number;
    log?: (line: string) => void;
    timers?: ControlTimers;
  } = {},
) {
  const log = options.log ?? (() => {});
  const control = (action: string, params: URLSearchParams) =>
    cloud.controls[action]?.(params);

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://fake.invalid');
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    if (req.method === 'GET' && url.pathname === '/') {
      send(200, cloud.state());
      return;
    }
    if (url.pathname.startsWith(CONTROL_PREFIX)) {
      const action = url.pathname.slice(CONTROL_PREFIX.length);
      const done = control(action, url.searchParams);
      log(`control ${action}: ${done ?? 'unknown action'}`);
      send(done ? 200 : 404, { done: done ?? null, state: cloud.state() });
      return;
    }

    const request: FakeRequest = {
      origin: `http://${req.headers.host ?? '127.0.0.1'}`,
      method: (req.method ?? 'GET').toUpperCase(),
      path: url.pathname,
      query: url.searchParams,
      body: parseBody(await readBody(req)),
      headers: headersOf(req),
    };
    const response = cloud.handle(request);
    if (!response) {
      log(`${request.method} ${url.pathname} → 404`);
      send(404, { error: `no fake ${request.method} ${url.pathname}` });
      return;
    }
    const text = await response.text();
    log(`${request.method} ${url.pathname} → ${text.slice(0, 80)}`);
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

/**
 * Starts a vendor's dev server from the command line: `--port`, plus each
 * vendor flag, which names the control it runs at start. A string flag's
 * value goes to that control as the parameter `param` names.
 */
export async function runFakeCloudServer(options: {
  name: string;
  defaultPort: number;
  create: (timers: ControlTimers) => ServedFakeCloud & { devices: string[] };
  flags: Record<
    string,
    | { type: 'string'; action: string; param: string }
    | { type: 'boolean'; action: string }
  >;
}): Promise<void> {
  const flagOptions = Object.fromEntries(
    Object.entries(options.flags).map(([flag, spec]) => [
      flag,
      { type: spec.type },
    ]),
  );
  const { values: parsed } = parseArgs({
    options: {
      port: { type: 'string', default: String(options.defaultPort) },
      ...flagOptions,
    },
  });

  const values: Record<string, unknown> = parsed;
  const prefix = `[${options.name}]`;
  const timers = new ControlTimers();
  const cloud = options.create(timers);
  const server = await serveFakeCloud(cloud, {
    port: Number(parsed.port),
    log: (line) => console.log(`${prefix} ${line}`),
    timers,
  });

  for (const [flag, spec] of Object.entries(options.flags)) {
    const value = values[flag];
    if (value === undefined || value === false) continue;
    const params = new URLSearchParams(
      spec.type === 'string' && typeof value === 'string'
        ? { [spec.param]: value }
        : {},
    );
    console.log(`${prefix} ${server.control(spec.action, params)}`);
  }

  console.log(`${prefix} fake cloud on ${server.url}`);
  console.log(`${prefix} devices: ${cloud.devices.join(', ')}`);
  console.log(
    `${prefix} scenarios: ${Object.keys(cloud.controls).join(', ')} (POST ${server.url}${CONTROL_PREFIX}<scenario>)`,
  );

  const shutdown = () => {
    void server.close().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
