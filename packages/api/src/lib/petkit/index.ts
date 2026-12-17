// Public surface for the petkit provider only.

export {
  PetKitClient,
  type PetKitClientOptions,
} from './client/PetKitClient.ts';
export {
  FEEDER_WITH_CAMERA,
  LITTER_WITH_CAMERA,
  PetKitDeviceType,
  V1_FEEDER_TYPES,
  V1_LITTER_TYPES,
  isV1PetKitDeviceType,
} from './const/devices.ts';
export { PETKIT_API_PATHS, PETKIT_BASE_URLS } from './const/endpoints.ts';
export {
  DEFAULT_REGION,
  DEFAULT_TIMEZONE,
  REGION_SERVER_LABELS,
} from './const/headers.ts';
export {
  PetKitAuthenticationError,
  PetKitAuthenticationUnregisteredEmailError,
  PetKitDeviceNotFoundError,
  PetKitError,
  PetKitInvalidHttpResponseError,
  PetKitInvalidResponseFormatError,
  PetKitRegionalServerNotFoundError,
  PetKitServerBusyError,
  PetKitSessionError,
  PetKitSessionExpiredError,
  PetKitTimeoutError,
} from './errors.ts';
export type {
  AccountData,
  PetKitCloudDevice,
  DeviceModelInfo,
  Pet,
} from './types/device.ts';
export type {
  FeederDevice,
  FeederEatRecord,
  FeederState,
} from './types/feeder.ts';
export type { IotInfo } from './types/iot.ts';
export {
  IotMqttListener,
  type IotMqttDiagnostics,
  type IotMqttListenerOptions,
  type IotMqttMessageEvent,
  type MqttClientFactory,
  type MqttConnectionStatus,
} from './mqtt/iotMqttListener.ts';
export {
  buildPetkitSubscribeTopic,
  buildPetkitWillTopic,
  parseMqttHost,
  signAliyunMqttCredentials,
  type AliyunMqttCredentials,
  type MqttEndpoint,
} from './mqtt/aliyunSign.ts';
export {
  parseIotMessage,
  type MqttInnerContent,
  type MqttPayload,
  type ParsedIotMessage,
} from './mqtt/parseIotMessage.ts';
export type {
  LitterDevice,
  LitterState,
  LitterVisitRecord,
  PetOutGraphEntry,
} from './types/litter.ts';
export type { LiveFeed } from './types/liveFeed.ts';
export type { RegionInfo, RegionServerGroup } from './types/region.ts';
export type { SessionInfo } from './types/session.ts';
export { groupRegionServers, matchRegion } from './utils/regionServers.ts';
export {
  buildDeviceDetailRequest,
  buildFeederRecordsRequest,
  buildFoodAddedRequest,
  buildLitterRecordsRequest,
  buildPetOutGraphRequest,
  isCameraFeeder,
  isCameraLitter,
  type RefilledHoppers,
} from './devices/apiRoutes.ts';
export { decryptPetKitData } from './media/decrypt.ts';
export {
  DownloadDecryptMedia,
  downloadAndDecryptPetKitMedia,
  type PetKitMediaFetch,
} from './media/downloadDecryptMedia.ts';
export {
  constructPetKitVideoUrl,
  getDateFromTimestamp,
  getRecordTimestamp,
  isPetKitSubscriptionActive,
} from './media/helpers.ts';
export { PetKitCloudMediaManager } from './media/MediaManager.ts';
export {
  AGORA_APP_ID,
  AGORA_RESPONSE_FLAGS,
  AGORA_SERVICE_IDS,
} from './streaming/constants.ts';
export {
  chooseAgoraServer,
  deriveAgoraPassword,
  getAgoraGatewayAddresses,
  getAgoraIceServers,
  getAgoraTurnAddresses,
  parseAgoraApiResponse,
  toAgoraApResponse,
  type AgoraEdgeAddress,
  type AgoraResponse,
} from './streaming/agoraApi.ts';
export {
  AgoraRtmSignaling,
  extractAgoraRtmCredentials,
  type AgoraRtmCredentials,
} from './streaming/agoraRtm.ts';
export {
  parseOfferSdpInfo,
  parseOfferToOrtc,
  parseSdp,
  type OfferSdpInfo,
} from './streaming/agoraSdp.ts';
export {
  AgoraWebSocketHandler,
  type AgoraWebSocketConnect,
  type AgoraWebSocketHandlerOptions,
  type AgoraWebSocketLike,
} from './streaming/agoraWebSocket.ts';
export {
  buildLiveFeedSession,
  toLiveFeedSession,
  type LiveFeedSession,
} from './streaming/liveFeedSession.ts';
export {
  grabLiveJpeg,
  type GrabLiveJpegOptions,
  type LiveFrameIceServer,
  type LiveFramePeer,
  type LiveFrameSessionHandle,
} from './streaming/liveFrameGrab.ts';
export {
  createWeriftLiveFramePeer,
  type WeriftLiveFramePeerOptions,
} from './streaming/weriftLiveFramePeer.ts';
export {
  PETKIT_FEEDER_RECORD_TYPES,
  PetKitMediaType,
  PetKitRecordType,
  type PetKitFeederMediaItem,
  type PetKitFeederMediaRecords,
  type PetKitLitterMediaRecord,
  type PetKitMediaCloud,
  type PetKitMediaFile,
} from './media/types.ts';
