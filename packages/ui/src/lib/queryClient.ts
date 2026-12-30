import { QueryClient } from '@tanstack/react-query';

/**
 * The app's query client. A save is tried even when the browser calls itself
 * offline, so it fails with a message instead of waiting unseen for the network.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { mutations: { networkMode: 'always' } },
  });
}
