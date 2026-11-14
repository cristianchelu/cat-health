import { type Static, Type } from '@fastify/type-provider-typebox';
import { literalUnion } from '../runtimeSchema.ts';

// TODO: Remove from here; use real schema
export const MediaMetadataSchema = Type.Object({
  width: Type.Optional(Type.Number()),
  height: Type.Optional(Type.Number()),
  duration: Type.Optional(Type.Number()),
  frameIndex: Type.Optional(Type.Number()),
  /** Seconds from activity start when this frame was scheduled. */
  captureOffsetSec: Type.Optional(Type.Number()),
  /** Snapshot config at capture time (stored on first frame). */
  intervalSec: Type.Optional(Type.Number()),
  firstFrameDelaySec: Type.Optional(Type.Number()),
});

// TODO: Remove from here; use real schema
export const MediaSchema = Type.Object({
  id: Type.Number(),
  created_at: Type.Number(),
  file_path: Type.String(),
  mime_type: Type.String(),
  file_size: Type.Number(),
  description: Type.Union([Type.String(), Type.Null()]),
  metadata: Type.Union([MediaMetadataSchema, Type.Null()]),
  relation: Type.Union([Type.String(), Type.Null()]),
});

export const GetEventMediaResponseSchema = Type.Array(MediaSchema);
export type GetEventMediaResponseDTO = Static<
  typeof GetEventMediaResponseSchema
>;

/** Largest file an event attachment may be, in bytes. */
export const ATTACHMENT_MAX_BYTES = 15_000_000;

/** File types an event attachment may be. */
export const ATTACHMENT_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;
export type AttachmentMimeType = (typeof ATTACHMENT_MIME_TYPES)[number];

export function isAttachmentMimeType(
  value: string,
): value is AttachmentMimeType {
  return ATTACHMENT_MIME_TYPES.some((type) => type === value);
}

/** Most attachments one event carries. */
export const ATTACHMENTS_PER_EVENT = 10;

/** A file held until the event it belongs to is saved. */
export const PostUploadResponseSchema = Type.Object({
  upload_id: Type.String(),
  mime_type: literalUnion(ATTACHMENT_MIME_TYPES),
  file_size: Type.Number(),
  /** Null for a PDF. */
  width: Type.Union([Type.Number(), Type.Null()]),
  height: Type.Union([Type.Number(), Type.Null()]),
});
export type PostUploadResponseDTO = Static<typeof PostUploadResponseSchema>;
