import * as React from 'react';
import { onlineManager } from '@tanstack/react-query';
import axios from 'axios';
import apiClient from '@/api/apiClient';

const CHECK_EVERY_MS = 1000;
const CHECK_TIMEOUT_MS = 3000;
/** A drop shorter than this passes without a word. */
const LOST_AFTER_MS = 2000;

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
 * Makes `onlineManager` say whether the server answers, so queries pause with
 * what they loaded while it does not and refetch once it does. A failed request
 * only prompts a check, since an offline device or a slow page fails one too.
 */
export function watchConnection(): void {
  let isChecking = false;
  let nextCheck: ReturnType<typeof setTimeout> | undefined;

  const check = async () => {
    if (isChecking) return;
    isChecking = true;
    clearTimeout(nextCheck);
    const isReachable = await isServerReachable();
    isChecking = false;
    onlineManager.setOnline(isReachable);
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
