export const DEFAULT_REGION = 'DE';
export const DEFAULT_TIMEZONE = 'Europe/Berlin';

/** Values sent in the login `client` field to mimic the official Android app. */
export const MOBILE_APP_PROFILE = {
  locale: 'en-US',
  name: '23127PN0CG',
  osVersion: '16.1',
  phoneBrand: 'Xiaomi',
  platform: 'android',
  source: 'app.petkit-android',
  version: '13.2.1',
} as const;

export const DEFAULT_HTTP_HEADERS = {
  accept: '*/*',
  acceptLanguage: 'en-US;q=1, it-US;q=0.9',
  acceptEncoding: 'gzip, deflate',
  contentType: 'application/x-www-form-urlencoded',
  userAgent: 'okhttp/3.14.9',
  imgVersion: '1',
  locale: 'en-US',
  client: `android(${MOBILE_APP_PROFILE.osVersion};${MOBILE_APP_PROFILE.name})`,
  hour: '24',
  apiVersion: MOBILE_APP_PROFILE.version,
} as const;

export const REGION_SERVER_LABELS: Record<string, string> = {
  'https://api.eu-pet.com/latest/': 'Europe',
  'https://api.petkt.com/latest/': 'International (Americas, global)',
  'https://api.petktasia.com/latest/': 'Asia',
  'https://api-ru.petkit.cn/latest/': 'Russia',
  'https://api.petkit.cn/6/': 'China',
};

export const REQUEST_TIMEOUT_MS = 30_000;
