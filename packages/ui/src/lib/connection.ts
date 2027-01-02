import * as React from 'react';
import { onlineManager } from '@tanstack/react-query';
import axios from 'axios';
import apiClient, { API_BASE_URL } from '@/api/apiClient';
import { withSignInParam } from './loginProxy';

const CHECK_EVERY_MS = 1000;
const CHECK_TIMEOUT_MS = 3000;
/** A drop shorter than this passes without a word. */
const LOST_AFTER_MS = 2000;

const LAST_SIGN_IN_KEY = 'lastSignInAttempt';
/** Keeps a page that comes back still signed out from reloading without end. */
const SIGN_IN_AGAIN_AFTER_MS = 30_000;

/** Nothing answered, or only a proxy in front of the server did. */
function isUnanswered(error: unknown): boolean {
  if (!axios.isAxiosError(error) || axios.isCancel(error)) return false;
  return !error.response || error.response.status >= 500;
}

async function isServerReachable(): Promise<boolean> {
  try {
    await apiClient.get('/healthcheck', { timeout: CHECK_TIMEOUT_MS });
    return true;
  } catch (error) {
    return !isUnanswered(error);
  }
}

/**
 * Whether a login proxy answers in place of the server. It redirects to a login
 * page on another host, which a normal request reports as a network failure.
 */
async function isSignInExpired(): Promise<boolean> {
  try {
    const response = await fetch(`${API_BASE_URL}/healthcheck`, {
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    return response.type === 'opaqueredirect';
  } catch {
    return false;
  }
}

/** Only a page load that reaches the server can show the proxy's login page. */
async function signInAgain(loadPage: (url: string) => void): Promise<void> {
  const lastAttempt = window.sessionStorage.getItem(LAST_SIGN_IN_KEY);
  const isTooSoon =
    lastAttempt !== null &&
    Date.now() - Number(lastAttempt) < SIGN_IN_AGAIN_AFTER_MS;
  if (isTooSoon || !(await isSignInExpired())) return;

  window.sessionStorage.setItem(LAST_SIGN_IN_KEY, String(Date.now()));
  loadPage(withSignInParam(window.location.href));
}

/**
 * Makes `onlineManager` say whether the server answers, so queries pause with
 * what they loaded while it does not and refetch once it does. A failed request
 * only prompts a check, since an offline device or a slow page fails one too.
 */
export function watchConnection(
  loadPage = (url: string) => window.location.assign(url),
): void {
  let isChecking = false;
  let nextCheck: ReturnType<typeof setTimeout> | undefined;

  const check = async () => {
    if (isChecking) return;
    isChecking = true;
    clearTimeout(nextCheck);
    const isReachable = await isServerReachable();
    onlineManager.setOnline(isReachable);
    if (!isReachable) await signInAgain(loadPage);
    isChecking = false;
    if (!isReachable) nextCheck = setTimeout(check, CHECK_EVERY_MS);
  };

  apiClient.interceptors.response.use(undefined, (error) => {
    if (isUnanswered(error)) void check();
    return Promise.reject(error);
  });

  onlineManager.setEventListener(() => {
    window.addEventListener('offline', check);
    window.addEventListener('online', check);
    return () => {
      window.removeEventListener('offline', check);
      window.removeEventListener('online', check);
    };
  });
}

function subscribeToNetwork(onChange: () => void) {
  window.addEventListener('offline', onChange);
  window.addEventListener('online', onChange);
  return () => {
    window.removeEventListener('offline', onChange);
    window.removeEventListener('online', onChange);
  };
}

/** What is missing: the network of the phone or computer itself, or the server. */
export type LostConnection = 'network' | 'server';

/** What has been out of reach for long enough to say so, if anything has. */
export function useLostConnection(): LostConnection | null {
  const isServerReached = React.useSyncExternalStore(
    onlineManager.subscribe,
    () => onlineManager.isOnline(),
  );
  const hasNetwork = React.useSyncExternalStore(
    subscribeToNetwork,
    () => navigator.onLine,
  );
  const [isLost, setIsLost] = React.useState(false);

  React.useEffect(() => {
    if (isServerReached) return;
    const timer = setTimeout(() => setIsLost(true), LOST_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setIsLost(false);
    };
  }, [isServerReached]);

  if (isServerReached || !isLost) return null;
  return hasNetwork ? 'server' : 'network';
}
