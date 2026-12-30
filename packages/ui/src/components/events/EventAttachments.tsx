import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { FileText, Paperclip } from 'lucide-react';
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MIME_TYPES,
  ATTACHMENT_TITLE_MAX_LENGTH,
  ATTACHMENTS_PER_EVENT,
  type GetEventMediaResponseDTO,
} from 'shared';

import { uploadAttachment } from '@/api/pets';
import { Button } from '@/components/ui/Button';
import { MediaGrid } from '@/components/ui/MediaGrid';
import { MediaTile } from '@/components/ui/MediaTile';
import { FormError, Input } from '@/components/ui/form';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { useSaveEventAttachments } from '@/hooks/queries/eventQueries';
import {
  attachmentsChanged,
  attachmentsRequestOf,
  keptItemsOf,
  problemWith,
  type AttachmentDraftItem,
  type AttachmentProblem,
  type UploadState,
} from './eventAttachmentsModel';
import './EventAttachments.css';

interface EventAttachmentsProps {
  eventId: number;
  /** The event's media linked as attachments. */
  attachments: GetEventMediaResponseDTO;
  /** Raised while the list holds unsaved changes. */
  onDirtyChange?: (dirty: boolean) => void;
}

const PROBLEM_KEYS = {
  type: 'event_details.attachment_type_error',
  size: 'event_details.attachment_size_error',
  count: 'event_details.attachment_count_error',
} as const satisfies Record<AttachmentProblem, string>;

/** What a file without a title is called. */
const kindLabelKey = (mimeType: string) =>
  mimeType === 'application/pdf'
    ? 'event_details.attachment_pdf_label'
    : 'event_details.attachment_photo_label';

/** The files on an event, each opened from its tile. */
const EventAttachmentGrid: React.FC<{
  attachments: GetEventMediaResponseDTO;
}> = ({ attachments }) => {
  const { t } = useTranslation();
  return (
    <MediaGrid size="sm">
      {attachments.map((media) => {
        const title = media.description ?? t(kindLabelKey(media.mime_type));
        return (
          <MediaTile
            key={media.id}
            src={
              media.mime_type.startsWith('image/')
                ? `api/media/${media.file_path}`
                : undefined
            }
            alt={title}
            footer={<span>{title}</span>}
            fallback={<FileText size={20} aria-hidden="true" />}
            onClick={() =>
              window.open(`api/media/${media.file_path}`, '_blank', 'noopener')
            }
          />
        );
      })}
    </MediaGrid>
  );
};

/**
 * The files a person attached to an event: a grid to open them from, and a
 * list with its own Cancel and Save to add, title and remove them, the way
 * the note commits on its own. A picked file is held by the server at once,
 * and only joins the event on Save.
 */
const EventAttachments: React.FC<EventAttachmentsProps> = ({
  eventId,
  attachments,
  onDirtyChange,
}) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const { mutateAsync: save, isPending: isSaving } =
    useSaveEventAttachments(eventId);
  const [items, setItems] = React.useState<AttachmentDraftItem[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const picker = React.useRef<HTMLInputElement>(null);
  const isEditing = items !== null;

  const isDirty = isEditing && attachmentsChanged(items, attachments);
  React.useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => onDirtyChange?.(false);
  }, [isDirty, onDirtyChange]);

  const setUpload = (key: string, upload: UploadState) =>
    setItems(
      (current) =>
        current?.map((item) =>
          item.key === key && item.kind === 'new' ? { ...item, upload } : item,
        ) ?? null,
    );

  const addFiles = (files: File[]) => {
    const base = items ?? keptItemsOf(attachments);
    const problem = problemWith(files, base.length);
    if (problem) {
      setError(
        t(PROBLEM_KEYS[problem], {
          size: formatNumber(ATTACHMENT_MAX_BYTES / 1_000_000),
          count: ATTACHMENTS_PER_EVENT,
        }),
      );
      return;
    }
    setError(null);
    const added = files.map(
      (file): AttachmentDraftItem => ({
        key: crypto.randomUUID(),
        kind: 'new',
        file,
        title: '',
        upload: { status: 'uploading' },
      }),
    );
    setItems([...base, ...added]);
    for (const item of added) {
      if (item.kind !== 'new') continue;
      uploadAttachment(item.file).then(
        (held) =>
          setUpload(item.key, { status: 'held', uploadId: held.upload_id }),
        () => setUpload(item.key, { status: 'failed' }),
      );
    }
  };

  const handleSave = async () => {
    if (!items) return;
    const request = attachmentsRequestOf(items);
    if (!request) return;
    setError(null);
    try {
      await save(request);
      setItems(null);
    } catch {
      setError(t('event_details.attachment_save_error'));
    }
  };

  const fileInput = (
    <input
      ref={picker}
      type="file"
      className="event-attachments-picker"
      accept={ATTACHMENT_MIME_TYPES.join(',')}
      multiple
      tabIndex={-1}
      aria-hidden="true"
      onChange={(event) => {
        addFiles(Array.from(event.target.files ?? []));
        event.target.value = '';
      }}
    />
  );
  const addButton = (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      onClick={() => picker.current?.click()}
      disabled={isSaving}
    >
      <Paperclip aria-hidden />
      {t('event_details.attachment_add_action')}
    </Button>
  );

  if (items) {
    const request = attachmentsRequestOf(items);
    return (
      <div className="event-attachments is-editing">
        {fileInput}
        <ul className="event-attachments-rows">
          {items.map((item) => (
            <li key={item.key} className="event-attachments-row">
              <AttachmentTile
                item={item}
                alt={item.title || t(kindLabelKey(mimeTypeOf(item)))}
                failedLabel={t('event_details.attachment_upload_error')}
              />
              <Input
                aria-label={t('event_details.attachment_title_label')}
                placeholder={t(kindLabelKey(mimeTypeOf(item)))}
                value={item.title}
                maxLength={ATTACHMENT_TITLE_MAX_LENGTH}
                disabled={isSaving}
                onChange={(event) =>
                  setItems(
                    (current) =>
                      current?.map((candidate) =>
                        candidate.key === item.key
                          ? { ...candidate, title: event.target.value }
                          : candidate,
                      ) ?? null,
                  )
                }
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isSaving}
                onClick={() =>
                  setItems(
                    (current) =>
                      current?.filter(
                        (candidate) => candidate.key !== item.key,
                      ) ?? null,
                  )
                }
              >
                {t('event_details.attachment_remove_action')}
              </Button>
            </li>
          ))}
        </ul>
        <div className="event-attachments-tools">{addButton}</div>
        {error && <FormError message={error} />}
        <div className="event-attachments-actions">
          <Button
            type="button"
            variant="neutral"
            size="sm"
            onClick={() => {
              setItems(null);
              setError(null);
            }}
            disabled={isSaving}
          >
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => void handleSave()}
            disabled={isSaving || !request || !isDirty}
          >
            {t('common.save')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="event-attachments">
      {fileInput}
      {attachments.length > 0 && (
        <EventAttachmentGrid attachments={attachments} />
      )}
      <div className="event-attachments-tools">
        {addButton}
        {attachments.length > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setItems(keptItemsOf(attachments));
              setError(null);
            }}
          >
            {t('event_details.attachment_edit_action')}
          </Button>
        )}
      </div>
      {error && <FormError message={error} />}
    </div>
  );
};

function mimeTypeOf(item: AttachmentDraftItem): string {
  return item.kind === 'kept' ? item.mimeType : item.file.type;
}

/** One attachment's square: the stored file, or a preview of the one just picked. */
const AttachmentTile: React.FC<{
  item: AttachmentDraftItem;
  alt: string;
  /** Pinned to a picked file the server would not hold. */
  failedLabel: string;
}> = ({ item, alt, failedLabel }) => {
  const preview = useObjectUrl(item.kind === 'new' ? item.file : undefined);
  const isImage = mimeTypeOf(item).startsWith('image/');
  const failed = item.kind === 'new' && item.upload.status === 'failed';
  const storedSrc =
    item.kind === 'kept' && isImage ? `api/media/${item.filePath}` : undefined;
  return (
    <MediaTile
      className="event-attachments-tile"
      src={item.kind === 'new' ? preview : storedSrc}
      alt={alt}
      busy={item.kind === 'new' && item.upload.status === 'uploading'}
      footer={failed ? <span>{failedLabel}</span> : undefined}
      footerTone={failed ? 'error' : 'neutral'}
      fallback={<FileText size={20} aria-hidden="true" />}
    />
  );
};

/** An object URL for a picked image, released when the file or the tile goes. */
function useObjectUrl(file: File | undefined): string | undefined {
  const [url, setUrl] = React.useState<string>();
  React.useEffect(() => {
    if (!file || !file.type.startsWith('image/')) return;
    const created = URL.createObjectURL(file);
    setUrl(created);
    return () => {
      URL.revokeObjectURL(created);
      setUrl(undefined);
    };
  }, [file]);
  return url;
}

EventAttachments.displayName = 'EventAttachments';

export { EventAttachmentGrid, EventAttachments, type EventAttachmentsProps };
