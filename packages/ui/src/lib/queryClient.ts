import { QueryClient } from '@tanstack/react-query';
import { isNotFoundError } from '@/api/apiClient';

/**
 * The app's query client. A save is tried even when the browser calls itself
 * offline, so it fails with a message instead of waiting unseen for the network.
 * A read is not tried again once the server says the record is gone.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      mutations: { networkMode: 'always' },
      queries: {
        retry: (failures, error) => failures < 3 && !isNotFoundError(error),
      },
    },
  });
}
