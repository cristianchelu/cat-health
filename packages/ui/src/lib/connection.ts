import * as React from 'react';
import { onlineManager } from '@tanstack/react-query';
import axios, { AxiosError, type AxiosResponse } from 'axios';
import apiClient, { API_BASE_URL } from '@/api/apiClient';

const CHECK_EVERY_MS = 1000;
const CHECK_TIMEOUT_MS = 3000;
/** A drop shorter than this passes without a word. */
const LOST_AFTER_MS = 2000;

const RELOADED_AT_KEY = 'reloadedForLoginAt';
/** Keeps a page that comes back without a login from reloading without end. */
const RELOAD_AGAIN_AFTER_MS = 30_000;

/** Whether a failed request may mean that the server itself was not reached. */
function isDoubtful(error: unknown): boolean {
  if (!axios.isAxiosError(error) || axios.isCancel(error)) return false;
  if (!error.response) return true;
  const { status } = error.response;
  return status === 401 || status === 403 || status >= 500;
}

function isWebPage(response: AxiosResponse): boolean {
  return String(response.headers['content-type']).includes('text/html');
}

/** Who answers at the server's address: a login in front of it counts as `other`. */
type Answerer = 'server' | 'other' | 'nobody';

/**
 * Redirects are not followed, since one to a login on another host would fail
 * like a server that is down. A 5xx is a proxy saying the server is.
 */
async function findAnswerer(): Promise<Answerer> {
  try {
    const response = await fetch(`${API_BASE_URL}/healthcheck`, {
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    if (response.status >= 500) return 'nobody';
    const isJson = response.headers
      .get('content-type')
      ?.includes('application/json');
    return response.ok && isJson ? 'server' : 'other';
  } catch {
    return 'nobody';
  }
}

/**
 * Lets whatever answers for the server show its own page, such as a login.
 * Inside a frame nothing reloads, as login pages refuse to be framed.
 */
function reloadForLogin(reloadPage: () => void): void {
  if (window.self !== window.top) return;
  const reloadedAt = Number(window.sessionStorage.getItem(RELOADED_AT_KEY));
  if (Date.now() - reloadedAt < RELOAD_AGAIN_AFTER_MS) return;

  window.sessionStorage.setItem(RELOADED_AT_KEY, String(Date.now()));
  reloadPage();
}

/**
 * Makes `onlineManager` say whether the server answers, so queries pause with
 * what they loaded while it does not and refetch once it does. A failed request
 * only prompts a check, since an offline device or a slow page fails one too.
 */
export function watchConnection(
  reloadPage = () => window.location.reload(),
): void {
  let isChecking = false;
  let nextCheck: ReturnType<typeof setTimeout> | undefined;

  const check = async () => {
    if (isChecking) return;
    isChecking = true;
    clearTimeout(nextCheck);
    const answerer = await findAnswerer();
    isChecking = false;
    onlineManager.setOnline(answerer === 'server');
    if (answerer === 'other') reloadForLogin(reloadPage);
    if (answerer !== 'server') nextCheck = setTimeout(check, CHECK_EVERY_MS);
  };

  apiClient.interceptors.response.use(
    (response) => {
      if (!isWebPage(response)) return response;
      void check();
      throw new AxiosError(
        'A web page came in place of data',
        AxiosError.ERR_BAD_RESPONSE,
        response.config,
        response.request,
        response,
      );
    },
    (error) => {
      if (isDoubtful(error)) void check();
      return Promise.reject(error);
    },
  );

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
