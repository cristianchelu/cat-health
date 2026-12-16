// Ported from homeassistant_petkit/agora_api.py and const.py

export const AGORA_APP_ID = '244c49951296440cbc1e3b937bf5e410';

export const AGORA_SERVICE_IDS = {
  CHOOSE_SERVER: 11,
  CLOUD_PROXY: 18,
  CLOUD_PROXY_5: 20,
  CLOUD_PROXY_FALLBACK: 26,
} as const;

export const AGORA_RESPONSE_FLAGS = {
  CHOOSE_SERVER: 4096,
  CLOUD_PROXY: 1048576,
  CLOUD_PROXY_5: 4194304,
  CLOUD_PROXY_FALLBACK: 4194310,
} as const;

export const AGORA_WEBCS_DOMAINS = [
  'webrtc2-ap-web-1.agora.io',
  'webrtc2-ap-web-2.agora.io',
  'webrtc2-ap-web-3.agora.io',
  'webrtc2-ap-web-4.agora.io',
] as const;

export const AGORA_WEBCS_BACKUP_DOMAINS = [
  'webrtc2-ap-web-5.agora.io',
  'webrtc2-ap-web-6.agora.io',
] as const;

export const AGORA_SIGNALING_DOMAINS = [
  'api.agora.io',
  'api.sd-rtn.com',
] as const;

export const AGORA_SIGNALING_PATH =
  '/dev/v2/project/{appId}/rtm/users/{userId}/peer_messages';
