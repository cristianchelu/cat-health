import { isIP } from 'node:net';

import type { FastifyRequest } from 'fastify';

/** Comma-separated env list, trimmed, blanks dropped. */
function envList(name: string): string[] {
  const raw = process.env[name];
  if (!raw?.trim()) return [];
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

export function corsAllowedOrigins(): Set<string> {
  return new Set(envList('CORS_ALLOWED_ORIGINS'));
}

const DEV_UI_ORIGINS = [
  /^http:\/\/localhost:5173$/,
  /^http:\/\/127\.0\.0\.1:5173$/,
  /^http:\/\/\d+\.\d+\.\d+\.\d+:5173$/,
  /^http:\/\/\[[\da-f:]+\]:5173$/i,
];

/** Whether a page on `origin` may call the API; CORS and the cross-site write guard both ask this. */
export function isAllowedOrigin(origin: string, allowed: Set<string>): boolean {
  if (allowed.has(origin)) return true;
  if (process.env.NODE_ENV === 'production') return false;
  return DEV_UI_ORIGINS.some((pattern) => pattern.test(origin));
}

/**
 * A request the browser says another site's page started, from an origin CORS
 * does not allow. CORS alone does not stop a write: a form post or a no-cors
 * fetch goes out without a preflight. Clients that are not browsers send no
 * `Sec-Fetch-Site` and pass.
 */
export function isCrossSiteBrowserRequest(
  headers: FastifyRequest['headers'],
  allowed: Set<string>,
): boolean {
  if (headers['sec-fetch-site'] !== 'cross-site') return false;
  const origin = headers.origin;
  return !origin || !isAllowedOrigin(origin, allowed);
}

/** Suffixes that only resolve on a home network, never through public DNS. */
const LOCAL_SUFFIXES = [
  '.local',
  '.localhost',
  '.lan',
  '.home.arpa',
  '.internal',
];

/** Hostnames and `*.domain` patterns the API answers for beyond the local ones. */
export interface AllowedHosts {
  exact: Set<string>;
  /** Each held with its leading dot, so `*.example.com` is `.example.com`. */
  suffixes: string[];
}

export function allowedHostsFromEnv(): AllowedHosts {
  const exact = new Set<string>();
  const suffixes: string[] = [];
  for (const entry of envList('ALLOWED_HOSTS')) {
    const host = entry.toLowerCase();
    if (host.startsWith('*.')) suffixes.push(host.slice(1));
    else exact.add(host);
  }
  return { exact, suffixes };
}

/** The name in a Host header, lowercased, without its port or IPv6 brackets. */
export function hostName(header: string): string {
  const host = header.trim().toLowerCase();
  if (host.startsWith('[')) {
    const end = host.indexOf(']');
    return end === -1 ? host : host.slice(1, end);
  }
  const withoutPort = host.replace(/:\d+$/, '');
  return withoutPort.endsWith('.') ? withoutPort.slice(0, -1) : withoutPort;
}

/**
 * Whether the API answers for `host`. A DNS-rebinding page reaches the API
 * under its own public name, so only addresses and names that public DNS
 * cannot hand out pass by default: IP literals, single-label names, and the
 * home-network suffixes. Anything else has to be listed in ALLOWED_HOSTS.
 */
export function isAllowedHost(host: string, allowed: AllowedHosts): boolean {
  if (isIP(host) !== 0) return true;
  if (host === 'localhost' || !host.includes('.')) return true;
  if (LOCAL_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  if (allowed.exact.has(host)) return true;
  return allowed.suffixes.some((suffix) => host.endsWith(suffix));
}
