import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENTS_PER_EVENT,
  isAttachmentMimeType,
  type GetEventMediaResponseDTO,
  type PutEventAttachmentsRequestDTO,
} from 'shared';

/** Where a picked file stands on its way to being held by the server. */
export type UploadState =
  | { status: 'uploading' }
  | { status: 'held'; uploadId: string }
  | { status: 'failed' };

/** One attachment while the list is being edited. */
export type AttachmentDraftItem =
  | {
      key: string;
      kind: 'kept';
      mediaId: number;
      filePath: string;
      mimeType: string;
      title: string;
    }
  | {
      key: string;
      kind: 'new';
      file: File;
      title: string;
      upload: UploadState;
    };

/** Why a picked file cannot be attached, before anything is sent. */
export type AttachmentProblem = 'type' | 'size' | 'count';

/** The draft a saved list starts from. */
export function keptItemsOf(
  attachments: GetEventMediaResponseDTO,
): AttachmentDraftItem[] {
  return attachments.map((media) => ({
    key: `media-${media.id}`,
    kind: 'kept',
    mediaId: media.id,
    filePath: media.file_path,
    mimeType: media.mime_type,
    title: media.description ?? '',
  }));
}

/** The first reason `files` cannot join `current`, or undefined when they all can. */
export function problemWith(
  files: readonly File[],
  current: number,
): AttachmentProblem | undefined {
  if (files.some((file) => !isAttachmentMimeType(file.type))) return 'type';
  if (files.some((file) => file.size > ATTACHMENT_MAX_BYTES)) return 'size';
  if (current + files.length > ATTACHMENTS_PER_EVENT) return 'count';
  return undefined;
}

/** The list to save, or undefined while a file is still on its way or has failed. */
export function attachmentsRequestOf(
  items: readonly AttachmentDraftItem[],
): PutEventAttachmentsRequestDTO | undefined {
  const attachments: PutEventAttachmentsRequestDTO['attachments'] = [];
  for (const item of items) {
    if (item.kind === 'kept') {
      attachments.push({ media_id: item.mediaId, title: item.title });
      continue;
    }
    if (item.upload.status !== 'held') return undefined;
    attachments.push({ upload_id: item.upload.uploadId, title: item.title });
  }
  return { attachments };
}

/** Whether the draft differs from the saved list. */
export function attachmentsChanged(
  items: readonly AttachmentDraftItem[],
  saved: GetEventMediaResponseDTO,
): boolean {
  if (items.some((item) => item.kind === 'new')) return true;
  if (items.length !== saved.length) return true;
  return items.some((item) => {
    const media = saved.find(
      (candidate) => item.kind === 'kept' && candidate.id === item.mediaId,
    );
    return (media?.description ?? '') !== item.title;
  });
}
