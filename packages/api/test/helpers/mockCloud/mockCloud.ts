import { readFileSync } from 'node:fs';
import { isRecord } from 'shared';

/**
 * The parts every vendor's mock cloud shares: routing a request to an answer,
 * recording what was asked, and loading captured replies. A vendor's mock
 * supplies its routes, its envelope, its auth and its literals; the same
 * routes serve tests through `fetchImpl` and the dev server through
 * `serveMockCloud`.
 */

export type Json = Record<string, unknown>;

/** One request as a route sees it, whichever transport it came over. */
export interface MockRequest {
  /** Scheme, host and port the request was sent to, for a reply that names the mock itself. */
  origin: string;
  method: string;
  path: string;
  query: URLSearchParams;
  /** A JSON object body, or a form's fields; `{}` when there is neither. */
  body: Json;
  headers: Headers;
}

export type MockAnswer = (request: MockRequest) => Response;

export interface MockRoute {
  /** Any method when left out. */
  method?: 'GET' | 'POST';
  /** The whole path, or a pattern for paths that carry a segment of their own. */
  path: string | RegExp;
  answer: MockAnswer;
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** A captured reply file, which must hold a JSON object. */
export function readCapture(directory: URL, name: string): Json {
  const json: unknown = JSON.parse(
    readFileSync(new URL(name, directory), 'utf8'),
  );
  if (!isRecord(json)) throw new Error(`capture ${name} is not an object`);
  return json;
}

export function objects(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

/** A body as the vendor sent it: a JSON object, else form fields. */
export function parseBody(raw: string): Json {
  if (!raw) return {};
  try {
    const json: unknown = JSON.parse(raw);
    return isRecord(json) ? json : {};
  } catch {
    return Object.fromEntries(new URLSearchParams(raw));
  }
}

function bodyText(body: RequestInit['body']): string {
  if (typeof body === 'string') return body;
  if (body instanceof URLSearchParams) return body.toString();
  return '';
}

export interface MockCloud {
  /** The answer for a request, or `undefined` when no route takes it. */
  handle(request: MockRequest): Response | undefined;
  /** A `fetch` over the routes, for `mock.method(globalThis, 'fetch', …)`. */
  fetchImpl: typeof fetch;
  /** Every request `fetchImpl` was given, oldest first. */
  seen: MockRequest[];
}

/**
 * Routes requests to answers. `fetchImpl` throws on a request no route
 * takes, so a test fails loudly at a call it did not plan for.
 */
export function createMockCloud(
  vendor: string,
  routes: readonly MockRoute[],
): MockCloud {
  const seen: MockRequest[] = [];

  const handle = (request: MockRequest) => {
    for (const route of routes) {
      if (route.method && route.method !== request.method) continue;
      const matches =
        typeof route.path === 'string'
          ? route.path === request.path
          : route.path.test(request.path);
      if (matches) return route.answer(request);
    }
    return undefined;
  };

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(
      input instanceof Request ? input.url : input.toString(),
    );
    const request: MockRequest = {
      origin: url.origin,
      method: (init?.method ?? 'GET').toUpperCase(),
      path: url.pathname,
      query: url.searchParams,
      body: parseBody(bodyText(init?.body)),
      headers: new Headers(init?.headers),
    };
    seen.push(request);
    const response = handle(request);
    if (!response) {
      throw new Error(
        `unexpected ${vendor} call ${request.method} ${url.pathname}`,
      );
    }
    return response;
  };

  return { handle, fetchImpl, seen };
}
