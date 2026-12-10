import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const DEVICE_URL_SCHEMES = new Set(['http:', 'https:']);
const MAX_REDIRECTS = 3;

/** A device URL the app will not fetch. Carries a 400 so a route lets it propagate. */
export class DeviceUrlRefused extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'DeviceUrlRefused';
  }
}

/**
 * Whether `address` is link-local: 169.254.0.0/16 or fe80::/10, IPv4-mapped
 * forms included. Cloud metadata services answer there, and no camera does.
 */
export function isLinkLocal(address: string): boolean {
  const lower = address.toLowerCase();
  const unmapped = lower.startsWith('::ffff:') ? lower.slice(7) : lower;
  if (isIP(unmapped) === 4) return unmapped.startsWith('169.254.');
  return isIP(lower) === 6 && /^fe[89ab]/.test(lower);
}

function bareHost(url: URL): string {
  return url.hostname.replace(/^\[(.*)\]$/, '$1');
}

/**
 * `raw` as a URL a device may be reached at: http or https, and not a
 * link-local address. LAN addresses pass, since that is where devices live.
 * Checks only what the URL itself says; `fetchDeviceUrl` also resolves names.
 */
export function checkDeviceUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new DeviceUrlRefused('The device URL is not a valid URL');
  }
  if (!DEVICE_URL_SCHEMES.has(url.protocol)) {
    throw new DeviceUrlRefused(
      `Device URLs must use http or https, not ${url.protocol.replace(/:$/, '')}`,
    );
  }
  if (isLinkLocal(bareHost(url))) {
    throw new DeviceUrlRefused(
      `${url.hostname} is a link-local address, which no device answers on`,
    );
  }
  return url;
}

async function assertResolvesOutsideLinkLocal(url: URL): Promise<void> {
  const host = bareHost(url);
  if (isIP(host) !== 0) return;
  // A name that does not resolve fails in fetch with its own error. Only IPv4
  // answers count: a .local name commonly also resolves to the device's own
  // fe80:: address, which fetch cannot reach without a zone anyway.
  const addresses = await lookup(host, { all: true }).catch(() => []);
  if (
    addresses.some(
      ({ address, family }) => family === 4 && isLinkLocal(address),
    )
  ) {
    throw new DeviceUrlRefused(
      `${url.hostname} resolves to a link-local address, which no device answers on`,
    );
  }
}

export interface DeviceFetchOptions {
  /** Query parameters that carry a credential, removed once a hop leaves the first host. */
  credentialParams?: readonly string[];
}

/**
 * `fetch` for a user-configured device URL. Redirects are followed by hand so
 * every hop passes `checkDeviceUrl` and resolves outside link-local. Once a
 * hop leaves the first host it carries no headers and none of the
 * `credentialParams`, even when the device wrote them into its redirect.
 */
export async function fetchDeviceUrl(
  raw: string | URL,
  init: RequestInit = {},
  { credentialParams = [] }: DeviceFetchOptions = {},
): Promise<Response> {
  const first = checkDeviceUrl(raw.toString());
  let url = first;
  for (let hop = 0; ; hop++) {
    await assertResolvesOutsideLinkLocal(url);
    const sameHost = url.host === first.host;
    if (!sameHost) {
      for (const param of credentialParams) url.searchParams.delete(param);
    }
    const response = await fetch(url, {
      ...init,
      headers: sameHost ? init.headers : undefined,
      redirect: 'manual',
    });
    const location = response.headers.get('location');
    if (response.status < 300 || response.status >= 400 || !location) {
      return response;
    }
    await response.body?.cancel();
    if (hop >= MAX_REDIRECTS) {
      throw new DeviceUrlRefused('The device redirected too many times');
    }
    url = checkDeviceUrl(new URL(location, url).toString());
  }
}
