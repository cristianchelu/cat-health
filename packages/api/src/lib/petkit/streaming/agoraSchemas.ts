import { Type, type Static } from '@fastify/type-provider-typebox';
import Compile from 'typebox/compile';

import { Maybe } from '../../responseShape.ts';
import { NumberOrString } from '../responseSchemas.ts';

/*
 * What Agora's choose-server endpoint and its edge socket send, as far as the
 * streaming code reads it. Numbers may arrive as strings, which the parser
 * converts; fields nothing reads stay open.
 */

const OpenDetail = Type.Record(Type.String(), Type.Unknown());

const AgoraBufferSchema = Type.Object({
  code: Maybe(NumberOrString),
  flag: Maybe(NumberOrString),
  uid: Maybe(NumberOrString),
  cert: Maybe(Type.String()),
  cid: Maybe(NumberOrString),
  cname: Maybe(Type.String()),
  edges_services: Maybe(Type.Array(Type.Unknown())),
  detail: Maybe(OpenDetail),
});

export const AgoraChooseServerResponseSchema = Type.Object({
  response_body: Maybe(
    Type.Array(Type.Object({ buffer: Maybe(AgoraBufferSchema) })),
  ),
  detail: Maybe(OpenDetail),
  enter_ts: Maybe(Type.Number()),
  opid: Maybe(Type.Number()),
});

/**
 * A buffer's `detail`, merged over the reply's: Agora keys its fields by
 * number. 8 is the TURN username, 4 its credential, and 19 the edges'
 * certificate fingerprints, `;`-separated in edge order.
 */
export const AgoraDetailSchema = Type.Object({
  '4': Maybe(Type.String()),
  '8': Maybe(NumberOrString),
  '19': Maybe(Type.String()),
});

/** One edge server; an entry without an address or a port is left out. */
export const AgoraEdgeSchema = Type.Object({
  ip: Type.String({ minLength: 1 }),
  port: NumberOrString,
});

/** Any message on the edge socket; `_message` is checked by its type's schema. */
export const AgoraSocketMessageSchema = Type.Object({
  _type: Maybe(Type.String()),
  _result: Maybe(Type.String()),
  _message: Maybe(Type.Unknown()),
});

export const AgoraAnswerMessageSchema = Type.Object({
  sdp: Maybe(Type.String()),
});

export const AgoraUserOnlineMessageSchema = Type.Object({
  uid: Type.Number(),
});

export const AgoraAddVideoStreamMessageSchema = Type.Object({
  uid: Type.Number(),
  video: Maybe(Type.Boolean()),
  ssrcId: Maybe(Type.Number()),
  rtxSsrcId: Maybe(Type.Number()),
  cname: Maybe(Type.String()),
});

const AgoraCandidateSchema = Type.Object({
  foundation: Maybe(Type.String()),
  protocol: Maybe(Type.String()),
  priority: Maybe(Type.Number()),
  ip: Type.String(),
  port: Type.Number(),
  type: Maybe(Type.String()),
  generation: Maybe(Type.Number()),
});
export type AgoraCandidate = Static<typeof AgoraCandidateSchema>;

const AgoraFingerprintSchema = Type.Object({
  fingerprint: Type.String(),
  hashFunction: Maybe(Type.String()),
  algorithm: Maybe(Type.String()),
});

const AgoraCodecSchema = Type.Object({
  payloadType: Type.Number(),
  rtpMap: Maybe(
    Type.Object({
      encodingName: Type.String(),
      clockRate: Maybe(Type.Number()),
      encodingParameters: Maybe(Type.Number()),
    }),
  ),
  rtcpFeedbacks: Maybe(
    Type.Array(
      Type.Object({
        type: Type.String(),
        parameter: Maybe(Type.String()),
      }),
    ),
  ),
  fmtp: Maybe(
    Type.Object({
      parameters: Maybe(Type.Record(Type.String(), NumberOrString)),
    }),
  ),
});
export type AgoraCodec = Static<typeof AgoraCodecSchema>;

const AgoraExtensionSchema = Type.Object({
  extensionName: Maybe(Type.String()),
});
export type AgoraExtension = Static<typeof AgoraExtensionSchema>;

const AgoraRtpCapabilityFields = {
  audioCodecs: Maybe(Type.Array(AgoraCodecSchema)),
  videoCodecs: Maybe(Type.Array(AgoraCodecSchema)),
  audioExtensions: Maybe(Type.Array(AgoraExtensionSchema)),
  videoExtensions: Maybe(Type.Array(AgoraExtensionSchema)),
};

const AgoraRtpCapabilitiesSchema = Type.Object(AgoraRtpCapabilityFields);
export type AgoraRtpCapabilities = Static<typeof AgoraRtpCapabilitiesSchema>;

/** The gateway's transport and codecs, which the answer SDP is written from. */
export const AgoraOrtcSchema = Type.Object({
  iceParameters: Maybe(
    Type.Object({
      iceUfrag: Maybe(Type.String()),
      icePwd: Maybe(Type.String()),
      candidates: Maybe(Type.Array(AgoraCandidateSchema)),
    }),
  ),
  dtlsParameters: Maybe(
    Type.Object({
      fingerprints: Maybe(Type.Array(AgoraFingerprintSchema)),
    }),
  ),
  /** One set per direction, or the set itself when it names none. */
  rtpCapabilities: Maybe(
    Type.Object({
      ...AgoraRtpCapabilityFields,
      sendrecv: Maybe(AgoraRtpCapabilitiesSchema),
      recv: Maybe(AgoraRtpCapabilitiesSchema),
      send: Maybe(AgoraRtpCapabilitiesSchema),
    }),
  ),
});
export type AgoraOrtc = Static<typeof AgoraOrtcSchema>;

/** A join reply; a success reply to anything else carries no `ortc`. */
export const AgoraJoinSuccessMessageSchema = Type.Object({
  ortc: Maybe(AgoraOrtcSchema),
});

/** What the RTM signaling endpoint answers a peer message with. */
export const AgoraSignalingResponseSchema = Type.Object({
  result: Maybe(Type.String()),
  code: Maybe(Type.String()),
});

export const ChooseServerResponseCheck = Compile(
  AgoraChooseServerResponseSchema,
);
export const DetailCheck = Compile(AgoraDetailSchema);
export const EdgeCheck = Compile(AgoraEdgeSchema);
export const SocketMessageCheck = Compile(AgoraSocketMessageSchema);
export const AnswerMessageCheck = Compile(AgoraAnswerMessageSchema);
export const UserOnlineMessageCheck = Compile(AgoraUserOnlineMessageSchema);
export const AddVideoStreamMessageCheck = Compile(
  AgoraAddVideoStreamMessageSchema,
);
export const JoinSuccessMessageCheck = Compile(AgoraJoinSuccessMessageSchema);
export const SignalingResponseCheck = Compile(AgoraSignalingResponseSchema);
