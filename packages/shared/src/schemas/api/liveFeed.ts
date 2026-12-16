import { Type, type Static } from '@fastify/type-provider-typebox';

/** ICE server entry for WebRTC-based live feeds. */
export const IceServerSchema = Type.Object({
  urls: Type.Union([Type.String(), Type.Array(Type.String())]),
  username: Type.Optional(Type.String()),
  credential: Type.Optional(Type.String()),
});
export type IceServerDTO = Static<typeof IceServerSchema>;

/**
 * Branded live-feed modes. UI picks a player from `mode` only — provider-specific
 * setup (Agora tokens, RTSP paths, etc.) stays inside the provider until exposed
 * through the generic signal/url handshake for that mode.
 */
export const LiveFeedModeSchema = Type.Union([
  Type.Literal('webrtc'),
  Type.Literal('hls'),
  Type.Literal('rtsp'),
  Type.Literal('mjpeg'),
]);
export type LiveFeedMode = Static<typeof LiveFeedModeSchema>;

/** WebRTC: server holds provider state; client uses session_id for signaling. */
export const WebRtcLiveFeedSessionSchema = Type.Object({
  mode: Type.Literal('webrtc'),
  session_id: Type.String(),
  ice_servers: Type.Array(IceServerSchema),
});
export type WebRtcLiveFeedSessionDTO = Static<
  typeof WebRtcLiveFeedSessionSchema
>;

/** HLS: direct playlist URL (e.g. proxied stream). */
export const HlsLiveFeedSessionSchema = Type.Object({
  mode: Type.Literal('hls'),
  url: Type.String(),
});
export type HlsLiveFeedSessionDTO = Static<typeof HlsLiveFeedSessionSchema>;

/** RTSP: direct or proxied RTSP URL for native/embedded players. */
export const RtspLiveFeedSessionSchema = Type.Object({
  mode: Type.Literal('rtsp'),
  url: Type.String(),
});
export type RtspLiveFeedSessionDTO = Static<typeof RtspLiveFeedSessionSchema>;

/** MJPEG: HTTP multipart JPEG stream URL. */
export const MjpegLiveFeedSessionSchema = Type.Object({
  mode: Type.Literal('mjpeg'),
  url: Type.String(),
});
export type MjpegLiveFeedSessionDTO = Static<typeof MjpegLiveFeedSessionSchema>;

export const LiveFeedSessionSchema = Type.Union([
  WebRtcLiveFeedSessionSchema,
  HlsLiveFeedSessionSchema,
  RtspLiveFeedSessionSchema,
  MjpegLiveFeedSessionSchema,
]);
export type LiveFeedSessionDTO = Static<typeof LiveFeedSessionSchema>;

export const GetLiveFeedResponseSchema = LiveFeedSessionSchema;

export const PostLiveFeedSignalBodySchema = Type.Object({
  session_id: Type.String(),
  offer_sdp: Type.String(),
});
export type PostLiveFeedSignalBodyDTO = Static<
  typeof PostLiveFeedSignalBodySchema
>;

export const PostLiveFeedSignalResponseSchema = Type.Object({
  answer_sdp: Type.String(),
});
export type PostLiveFeedSignalResponseDTO = Static<
  typeof PostLiveFeedSignalResponseSchema
>;

export function isWebRtcLiveFeedSession(
  session: LiveFeedSessionDTO,
): session is WebRtcLiveFeedSessionDTO {
  return session.mode === 'webrtc';
}

export function isHlsLiveFeedSession(
  session: LiveFeedSessionDTO,
): session is HlsLiveFeedSessionDTO {
  return session.mode === 'hls';
}

export function isRtspLiveFeedSession(
  session: LiveFeedSessionDTO,
): session is RtspLiveFeedSessionDTO {
  return session.mode === 'rtsp';
}

export function isMjpegLiveFeedSession(
  session: LiveFeedSessionDTO,
): session is MjpegLiveFeedSessionDTO {
  return session.mode === 'mjpeg';
}
