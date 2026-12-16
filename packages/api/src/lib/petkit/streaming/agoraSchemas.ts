import { Type, type TSchema } from '@fastify/type-provider-typebox';
import Compile from 'typebox/compile';

/*
 * What Agora's choose-server endpoint answers, as far as `parseAgoraApiResponse`
 * reads it. Numbers may arrive as strings, which the parser converts; fields
 * nothing reads stay open.
 */

const Maybe = <S extends TSchema>(schema: S) =>
  Type.Optional(Type.Union([schema, Type.Null()]));

const NumberOrString = Type.Union([Type.Number(), Type.String()]);
const Detail = Type.Record(Type.String(), Type.Unknown());

const AgoraBufferSchema = Type.Object({
  code: Maybe(NumberOrString),
  flag: Maybe(NumberOrString),
  uid: Maybe(NumberOrString),
  cert: Maybe(Type.String()),
  cid: Maybe(NumberOrString),
  cname: Maybe(Type.String()),
  edges_services: Maybe(Type.Array(Type.Unknown())),
  detail: Maybe(Detail),
});

export const AgoraChooseServerResponseSchema = Type.Object({
  response_body: Maybe(
    Type.Array(Type.Object({ buffer: Maybe(AgoraBufferSchema) })),
  ),
  detail: Maybe(Detail),
  enter_ts: Maybe(Type.Number()),
  opid: Maybe(Type.Number()),
});

/** One edge server; an entry without an address or a port is left out. */
export const AgoraEdgeSchema = Type.Object({
  ip: Type.String({ minLength: 1 }),
  port: NumberOrString,
});

export const AgoraChooseServerResponseCheck = Compile(
  AgoraChooseServerResponseSchema,
);
export const AgoraEdgeCheck = Compile(AgoraEdgeSchema);
