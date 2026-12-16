import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { isRecord } from 'shared';

import type { PetLibroReplayCloud } from './replayCloud.ts';

const MINUTE = 60_000;

/** The prefix of the routes that switch scenarios; PetLibro has no such path. */
export const REPLAY_CONTROL_PREFIX = '/__replay/';

/**
 * Scenario switches, by name, with their parameters as strings (a query
 * string or a CLI flag). Each answers what it did.
 */
export type ReplayControl = (
  action: string,
  params: URLSearchParams,
) => string | undefined;

/** A query value as the JSON it spells (`false`, `12`), or as text. */
function jsonOrText(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/** The control actions, plus the timers that the repeating ones own. */
export function replayControls(cloud: PetLibroReplayCloud) {
  let dispenseTimer: ReturnType<typeof setInterval> | undefined;
  const onlineTimers = new Set<ReturnType<typeof setTimeout>>();

  const number = (params: URLSearchParams, key: string) => {
    const raw = params.get(key);
    return raw == null || raw === '' ? undefined : Number(raw);
  };
  const flag = (params: URLSearchParams) => params.get('on') !== 'false';

  const control: ReplayControl = (action, params) => {
    const sn = params.get('sn') ?? undefined;
    switch (action) {
      case 'dispense': {
        cloud.dispense({ sn, portions: number(params, 'portions') });
        return `dispensed on ${sn ?? 'every feeder'}`;
      }
      case 'dispense-every': {
        clearInterval(dispenseTimer);
        const minutes = number(params, 'minutes') ?? 0;
        if (minutes <= 0) return 'stopped dispensing';
        const portions = number(params, 'portions');
        dispenseTimer = setInterval(
          () => cloud.dispense({ sn, portions }),
          minutes * MINUTE,
        );
        return `dispensing every ${minutes} min on ${sn ?? 'every feeder'}`;
      }
      case 'offline': {
        const target = sn ?? cloud.serials[0];
        if (!target) return undefined;
        cloud.setOnline(target, false);
        const minutes = number(params, 'minutes');
        if (minutes == null) return `${target} offline`;
        const timer = setTimeout(() => {
          onlineTimers.delete(timer);
          cloud.setOnline(target, true);
        }, minutes * MINUTE);
        onlineTimers.add(timer);
        return `${target} offline for ${minutes} min`;
      }
      case 'online': {
        const target = sn ?? cloud.serials[0];
        if (!target) return undefined;
        cloud.setOnline(target, true);
        return `${target} online`;
      }
      case 'real-info': {
        if (!sn) return undefined;
        const fields = Object.fromEntries(
          [...params]
            .filter(([key]) => key !== 'sn')
            .map(([key, raw]) => [key, jsonOrText(raw)]),
        );
        cloud.setRealInfo(sn, fields);
        return `${sn} realInfo ${JSON.stringify(fields)}`;
      }
      case 'reshape': {
        cloud.setReshaped(flag(params));
        return `reshaped work records ${flag(params) ? 'on' : 'off'}`;
      }
      case 'refuse-login': {
        cloud.setRefusingLogin(flag(params));
        return `refusing login ${flag(params) ? 'on' : 'off'}`;
      }
      default:
        return undefined;
    }
  };

  const stop = () => {
    clearInterval(dispenseTimer);
    for (const timer of onlineTimers) clearTimeout(timer);
    onlineTimers.clear();
  };

  return { control, stop };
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
 * The replay cloud over HTTP: PetLibro's paths answer from `cloud`, and
 * `POST /__replay/<action>?…` switches a scenario. `GET /` shows the state.
 */
export async function serveReplayCloud(
  cloud: PetLibroReplayCloud,
  options: { port?: number; log?: (line: string) => void } = {},
) {
  const { control, stop } = replayControls(cloud);
  const log = options.log ?? (() => {});

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://replay.invalid');
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    if (req.method === 'GET' && url.pathname === '/') {
      send(200, cloud.state());
      return;
    }
    if (url.pathname.startsWith(REPLAY_CONTROL_PREFIX)) {
      const action = url.pathname.slice(REPLAY_CONTROL_PREFIX.length);
      const done = control(action, url.searchParams);
      log(`control ${action}: ${done ?? 'unknown action'}`);
      send(done ? 200 : 404, { done: done ?? null, state: cloud.state() });
      return;
    }

    const handler = cloud.handlers[url.pathname];
    if (req.method !== 'POST' || !handler) {
      log(`${req.method} ${url.pathname} → 404`);
      send(404, { error: `no replayed ${req.method} ${url.pathname}` });
      return;
    }
    const raw = await readBody(req);
    let parsed: unknown;
    try {
      parsed = raw ? JSON.parse(raw) : {};
    } catch {
      send(400, { error: 'body is not JSON' });
      return;
    }
    const body = isRecord(parsed) ? parsed : {};
    const response = handler(body, headersOf(req));
    const text = await response.text();
    log(`POST ${url.pathname} → ${text.slice(0, 80)}`);
    res.writeHead(response.status, { 'content-type': 'application/json' });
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
      stop();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
