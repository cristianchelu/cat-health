import axios from 'axios';

export const API_BASE_URL = 'api';

/** How long a page waits for what it reads. */
const READ_TIMEOUT_MS = 10_000;

/** For a read that asks a device or a cloud, which can take far longer. */
export const NO_TIMEOUT = { timeout: 0 };

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: READ_TIMEOUT_MS,
});

/* Writes are not timed: one the app gave up on may still go through. Run
   synchronously, so a request made while the page closes still gets out. */
apiClient.interceptors.request.use(
  (config) => (config.method === 'get' ? config : { ...config, ...NO_TIMEOUT }),
  null,
  { synchronous: true },
);

export function apiErrorMessage(error: unknown, fallback: string): string {
  if (!axios.isAxiosError(error)) return fallback;
  const data = error.response?.data;
  if (
    data &&
    typeof data === 'object' &&
    'message' in data &&
    typeof data.message === 'string' &&
    data.message.trim() !== ''
  ) {
    return data.message;
  }
  return fallback;
}

/**
 * The server answered that the record is gone. Any other failed refresh leaves
 * a page with what it last read, and with whatever is being typed on it.
 */
export function isNotFoundError(error: unknown): boolean {
  return axios.isAxiosError(error) && error.response?.status === 404;
}

export default apiClient;
