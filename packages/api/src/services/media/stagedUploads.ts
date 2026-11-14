import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { type Static, Type } from '@fastify/type-provider-typebox';
import {
  ATTACHMENT_MIME_TYPES,
  isAttachmentMimeType,
  literalUnion,
  parseWithSchema,
  type AttachmentMimeType,
} from 'shared';

import { getMediaTempPath } from '../../mediaPaths.ts';

/** Long edge a stored photo is scaled down to; enough to read a lab slip. */
const MAX_IMAGE_EDGE = 3000;

/** How long a file waits for the event it was picked for. */
export const STAGED_UPLOAD_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const EXTENSION: Record<AttachmentMimeType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

const UPLOAD_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const StagedUploadSidecarSchema = Type.Object({
  id: Type.String(),
  mimeType: literalUnion(ATTACHMENT_MIME_TYPES),
  fileSize: Type.Number(),
  /** Null for a PDF. */
  width: Type.Union([Type.Number(), Type.Null()]),
  height: Type.Union([Type.Number(), Type.Null()]),
});

export type StagedUpload = Static<typeof StagedUploadSidecarSchema> & {
  /** Absolute path of the held file. */
  path: string;
};

/** An upload refused for what it is; the route lets it reach Fastify's error handler. */
export class UploadRefused extends Error {
  readonly statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

function stagedDir(): string {
  return path.join(getMediaTempPath(), 'uploads');
}

/**
 * Holds `bytes` until an event claims them. A photo is turned upright and
 * scaled down, and leaves without its metadata, so a phone's GPS position is
 * never stored. A PDF must start like one and is kept as it is.
 */
export async function stageUpload(
  bytes: Buffer,
  declaredType: string,
): Promise<StagedUpload> {
  if (!isAttachmentMimeType(declaredType)) {
    throw new UploadRefused(
      415,
      `Attachments must be one of ${ATTACHMENT_MIME_TYPES.join(', ')}`,
    );
  }
  const normalized = await normalize(bytes, declaredType);

  const id = crypto.randomUUID();
  await fs.mkdir(stagedDir(), { recursive: true });
  await fs.writeFile(heldPath(id, declaredType), normalized.bytes);

  const sidecar: Static<typeof StagedUploadSidecarSchema> = {
    id,
    mimeType: declaredType,
    fileSize: normalized.bytes.length,
    width: normalized.width,
    height: normalized.height,
  };
  await fs.writeFile(sidecarPath(id), JSON.stringify(sidecar));
  return { ...sidecar, path: heldPath(id, declaredType) };
}

/** The held file, or undefined when it was never staged or has been pruned. */
export async function readStagedUpload(
  id: string,
): Promise<StagedUpload | undefined> {
  if (!UPLOAD_ID.test(id)) return undefined;
  const text = await fs
    .readFile(sidecarPath(id), 'utf8')
    .catch(() => undefined);
  if (text === undefined) return undefined;
  const sidecar = parseWithSchema(StagedUploadSidecarSchema, JSON.parse(text));
  if (!sidecar || sidecar.id !== id) return undefined;
  return { ...sidecar, path: heldPath(id, sidecar.mimeType) };
}

/** Lets a held file go once a copy of it is in the media tree. */
export async function forgetStagedUpload(upload: StagedUpload): Promise<void> {
  await Promise.all([
    fs.rm(upload.path, { force: true }),
    fs.rm(sidecarPath(upload.id), { force: true }),
  ]);
}

/** Removes every held file older than `maxAgeMs`; returns how many went. */
export async function pruneStagedUploads(
  maxAgeMs: number = STAGED_UPLOAD_MAX_AGE_MS,
  now: number = Date.now(),
): Promise<number> {
  const dir = stagedDir();
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return 0;
  }
  let removed = 0;
  for (const name of names) {
    const filePath = path.join(dir, name);
    const stats = await fs.stat(filePath).catch(() => undefined);
    if (!stats || now - stats.mtimeMs < maxAgeMs) continue;
    await fs.rm(filePath, { force: true });
    removed += 1;
  }
  return removed;
}

function sidecarPath(id: string): string {
  return path.join(stagedDir(), `${id}.json`);
}

function heldPath(id: string, type: AttachmentMimeType): string {
  return path.join(stagedDir(), `${id}.${EXTENSION[type]}`);
}

interface Normalized {
  bytes: Buffer;
  width: number | null;
  height: number | null;
}

const SHARP_FORMAT: Record<
  Exclude<AttachmentMimeType, 'application/pdf'>,
  string
> = {
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
};

async function normalize(
  bytes: Buffer,
  type: AttachmentMimeType,
): Promise<Normalized> {
  if (type === 'application/pdf') {
    if (!bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      throw new UploadRefused(415, 'The file is not a PDF');
    }
    return { bytes, width: null, height: null };
  }

  const format = await sharp(bytes)
    .metadata()
    .then((metadata) => metadata.format)
    .catch(() => undefined);
  if (format !== SHARP_FORMAT[type]) {
    throw new UploadRefused(415, `The file is not a ${type} image`);
  }

  const pipeline = sharp(bytes, { failOn: 'error' }).rotate().resize({
    width: MAX_IMAGE_EDGE,
    height: MAX_IMAGE_EDGE,
    fit: 'inside',
    withoutEnlargement: true,
  });
  const encoded = await encoderFor(pipeline, type).toBuffer({
    resolveWithObject: true,
  });
  return {
    bytes: encoded.data,
    width: encoded.info.width,
    height: encoded.info.height,
  };
}

function encoderFor(
  pipeline: sharp.Sharp,
  type: Exclude<AttachmentMimeType, 'application/pdf'>,
): sharp.Sharp {
  if (type === 'image/png') return pipeline.png();
  if (type === 'image/webp') return pipeline.webp({ quality: 85 });
  return pipeline.jpeg({ quality: 85 });
}
