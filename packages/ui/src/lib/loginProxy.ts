/** Marks a page load that must reach the server, so a login proxy can answer it. */
const SIGN_IN_PARAM = 'sign-in';

/**
 * Path and query of the page loads the service worker leaves to the server.
 * Cloudflare Access finishes a sign-in under `/cdn-cgi/` on the app's own host.
 */
export const SERVER_ONLY_PAGES = [
  /^\/api\//,
  /^\/cdn-cgi\//,
  new RegExp(`[?&]${SIGN_IN_PARAM}=`),
];

export function withSignInParam(url: string): string {
  const target = new URL(url);
  target.searchParams.set(SIGN_IN_PARAM, '1');
  return target.href;
}

export function withoutSignInParam(url: string): string {
  const target = new URL(url);
  target.searchParams.delete(SIGN_IN_PARAM);
  return target.href;
}
