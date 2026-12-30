import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  Calculator,
  Cat,
  Download,
  History,
  ImageOff,
  VideoOff,
  MoreVertical,
  Pencil,
  ScanSearch,
  Trash2,
  Undo2,
  Waves,
} from 'lucide-react';
import {
  ATTACHMENT_RELATION,
  isPetEvent,
  type EventDataDTO,
  type GetEventListItemDTO,
} from 'shared';

import { useToast } from '@/hooks/context/useToast';
import { usePets } from '@/hooks/queries/petQueries';
import { useDevices } from '@/hooks/queries/deviceQueries';
import {
  useAnalyzeLitterboxEvent,
  useEventMedia,
  useReidentifyLaterVisits,
  useRestoreEvent,
  useUpdateEvent,
} from '@/hooks/queries/eventQueries';
import { DialogTitle } from '@/components/ui/Dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/DropdownMenu';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { StatusPill } from '@/components/ui/StatusPill';
import Avatar from '@/components/ui/Avatar';
import { FallbackImage } from '@/components/ui/FallbackImage';
import {
  attributionFromEvent,
  attributionSelectValue,
  causeLabelKey,
} from '@/lib/eventAttribution';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { EVENT_TITLE_KEYS } from '@/lib/eventLabels';

import TimelapsePlayer from './TimelapsePlayer';
import { buildTimelapseTimeline } from './buildTimelapseTimeline';
import EventFacts, { Fact } from './EventFacts';
import { buildEventFacts, type EventFact } from './buildEventFacts';
import EventCatSelect from './EventCatSelect';
import EventWhoBand from './EventWhoBand';
import EventCheck from './meta/EventCheck';
import EventNoteField, { EventNote } from './EventNoteField';
import { EventAttachmentGrid, EventAttachments } from './EventAttachments';
import { useAttributionOptions } from './useAttributionOptions';
import { BROWSE_REUSE_MS, useEventDetail } from './useEventDetail';

/** Event variants that carry a duration (seconds). */
function getEventDurationSeconds(data: EventDataDTO): number | undefined {
  switch (data.type) {
    case 'water_intake':
    case 'litterbox_use':
    case 'food_intake':
      return data.duration;
    default:
      return undefined;
  }
}

export interface EventReadPageProps {
  event: GetEventListItemDTO;
  /** False for a page waiting beside the one on screen: loaded, but still. */
  isActive: boolean;
  /** Where this event stands among the ones being browsed. */
  position?: { index: number; total: number };
  /** Its cat is on the way to the server. */
  isSavingCause: boolean;
  onPickCause: (event: GetEventListItemDTO, value: string) => void;
  onOpenCausePage: () => void;
  onEdit: () => void;
  onAdvanced: () => void;
  onHistory: () => void;
  onDelete: () => void;
  onNoteDirtyChange: (dirty: boolean) => void;
  onAttachmentsDirtyChange: (dirty: boolean) => void;
}

const EventReadPage: React.FC<EventReadPageProps> = ({
  event,
  isActive,
  position,
  isSavingCause,
  onPickCause,
  onOpenCausePage,
  onEdit,
  onAdvanced,
  onHistory,
  onDelete,
  onNoteDirtyChange,
  onAttachmentsDirtyChange,
}) => {
  const { t } = useTranslation();
  const { formatEventTime } = useFormatters();
  const { data: pets } = usePets({ staleTime: BROWSE_REUSE_MS });
  const { data: devices } = useDevices({ staleTime: BROWSE_REUSE_MS });
  const { data: media, isLoading: isLoadingMedia } = useEventMedia(event.id);
  const { mutateAsync: updateEvent } = useUpdateEvent();
  const { mutateAsync: runAnalyze, isPending: isAnalyzing } =
    useAnalyzeLitterboxEvent();
  const { mutateAsync: restoreEvent, isPending: isRestoring } =
    useRestoreEvent();
  const { mutateAsync: reidentifyLaterVisits, isPending: isReidentifying } =
    useReidentifyLaterVisits();
  const showToast = useToast();
  const { displayEvent, children, advancedSignal } = useEventDetail(event);
  const isDeleted = displayEvent.deleted;
  const isVisit = displayEvent.data.type === 'litterbox_use';
  const deviceId = displayEvent.device_id;
  const hasLitterboxChartWeights = advancedSignal?.type === 'litterbox_use';
  const options = useAttributionOptions(displayEvent);

  /* The stage draws what a device captured; what a person attached has its
     own block below the note. */
  const { deviceMedia, attachments } = React.useMemo(
    () => ({
      deviceMedia: (media ?? []).filter(
        (m) => m.relation !== ATTACHMENT_RELATION,
      ),
      attachments: (media ?? []).filter(
        (m) => m.relation === ATTACHMENT_RELATION,
      ),
    }),
    [media],
  );
  const hasMedia = deviceMedia.length > 0;

  const { imageFrames, videoItems, hasTimelapse } = React.useMemo(() => {
    if (!deviceMedia.length) {
      return { imageFrames: [], videoItems: [], hasTimelapse: false };
    }

    const images = deviceMedia.filter((m) => m.mime_type.startsWith('image/'));
    const videos = deviceMedia.filter((m) => m.mime_type.startsWith('video/'));
    const timelapse =
      images.length > 1 || images.some((m) => m.relation === 'timelapse');

    return { imageFrames: images, videoItems: videos, hasTimelapse: timelapse };
  }, [deviceMedia]);

  const timelapseTimeline = React.useMemo(() => {
    const eventDurationSec = displayEvent
      ? getEventDurationSeconds(displayEvent.data)
      : undefined;
    return buildTimelapseTimeline(imageFrames, eventDurationSec);
  }, [displayEvent, imageFrames]);

  /* `||`, not `??`: an empty-string path is no path — it can neither be
     downloaded nor justify the menu entry that offers to. Non-null from here
     on means "there is a file to hand over". */
  const downloadMediaPath =
    imageFrames[0]?.file_path || deviceMedia[0]?.file_path || undefined;

  const showFailure = () => showToast({ text: t('event_history.step_error') });

  const handleRestore = () =>
    restoreEvent({ eventId: displayEvent.id }).catch(showFailure);

  const handleAnalyze = () => runAnalyze(displayEvent.id).catch(showFailure);

  const handleReidentify = async (deviceId: number) => {
    try {
      await reidentifyLaterVisits({ deviceId, after: displayEvent.timestamp });
      showToast({ text: t('event_details.reidentify_done') });
    } catch {
      showToast({ text: t('event_details.reidentify_error') });
    }
  };

  const handleSaveNote = async (note: string) => {
    try {
      await updateEvent({ eventId: displayEvent.id, data: { note } });
    } catch (error) {
      showFailure();
      throw error;
    }
  };

  const pet =
    displayEvent.pet_id != null
      ? pets?.find((p) => p.id === displayEvent.pet_id)
      : undefined;
  const device =
    displayEvent.device_id != null
      ? devices?.find((d) => d.id === displayEvent.device_id)
      : undefined;

  /*
   * A camera on the device is what makes a missing clip worth showing. With
   * one, an empty stage is a failure — the recording that should exist does
   * not. Without one there was never going to be a clip, so the surface simply
   * starts at the title.
   *
   * Gated on the camera, not the fetch, so no empty stage flashes on events that
   * never had a clip.
   */
  const hasCamera = device?.camera_link != null;
  const showsStage = hasCamera || hasMedia;

  /**
   * Who the event is about. A settled non-pet cause is a subject too — naming
   * the robot vacuum is the whole point of having the cause.
   */
  const subject =
    displayEvent.caused_by === 'pet'
      ? (pet?.name ?? t(causeLabelKey('pet')))
      : displayEvent.caused_by === 'unknown'
        ? null
        : t(causeLabelKey(displayEvent.caused_by));

  /* The kind of event alone: a sentence naming the cat would overflow on a long
     name and carry English grammar into every translation. */
  const title = t(EVENT_TITLE_KEYS[displayEvent.data.type]);

  const facts = buildEventFacts({ event: displayEvent, children, t });

  /*
   * The subject is a reading like any other, so it takes a slot rather than
   * the headline — its glyph is the cat's own face, which is a better label
   * than any word for it.
   */
  const catFact: EventFact | null = isPetEvent(displayEvent.data.type)
    ? {
        key: 'subject',
        tone:
          subject && displayEvent.caused_by === 'pet' ? 'identity' : 'neutral',
        glyph:
          displayEvent.caused_by === 'pet' ? (
            <Avatar
              size="sm"
              src={pet?.avatar_url}
              alt=""
              fallbackIcon={<Cat size={16} aria-hidden />}
            />
          ) : (
            <Cat aria-hidden />
          ),
        value: subject ?? t('event_details.fact_cat_unidentified'),
        label: t('event_details.fact_cat'),
      }
    : null;
  // Who a deleted event was about is no longer a question.
  const isCatUnconfirmed =
    !isDeleted && displayEvent.attention.includes('pet_unconfirmed');
  const isCatOpen =
    isCatUnconfirmed ||
    (!isDeleted &&
      displayEvent.device_id !== null &&
      displayEvent.caused_by === 'unknown');
  // Until somebody answers, no option is chosen, so "Not sure" is one too.
  const cause = displayEvent.attention.includes('pet_unknown')
    ? ''
    : attributionSelectValue(attributionFromEvent(displayEvent));

  /* A chip read included: the chip names the tag's pet
     (`isPetPositivelyIdentified`), not the amount. */
  const menuHasEdit = !isDeleted && isPetEvent(displayEvent.data.type);
  const Title = isActive ? DialogTitle : 'h2';

  return (
    <>
      {/* Media only; the signal has a page of its own, `EventAdvancedDetails`. */}
      {showsStage && (
        <div className="event-details-stage">
          {isLoadingMedia && (
            <div className="event-details-stage-note">
              <Spinner size={24} />
            </div>
          )}
          {!isLoadingMedia && !hasMedia && (
            /* The camera tab's own glyph for "nothing to show", and
                 nothing else: the empty stage is the message. */
            <div
              className="event-details-stage-note"
              title={t('event_details.no_recording')}
              aria-label={t('event_details.no_recording')}
            >
              <VideoOff size={28} aria-hidden="true" />
            </div>
          )}
          {!isLoadingMedia && hasMedia && (
            <div className="event-details-media-stack">
              {timelapseTimeline && (
                <TimelapsePlayer
                  isActive={isActive}
                  frames={timelapseTimeline.frames}
                  durationSec={timelapseTimeline.durationSec}
                  intervalSec={timelapseTimeline.intervalSec}
                  alt={t('event_details.event_media_alt')}
                />
              )}
              {imageFrames.length === 1 && !hasTimelapse && (
                <div className="event-details-media-still">
                  <FallbackImage
                    src={`api/media/${imageFrames[0].file_path}`}
                    alt={t('event_details.event_media_alt')}
                    fit="contain"
                    fallback={<ImageOff size={24} aria-hidden="true" />}
                  />
                </div>
              )}
              {videoItems.map((m) => (
                <div
                  key={m.id}
                  className="event-details-media-video"
                  /* Native video controls scrub horizontally but are
                       neither a scroller nor a form control, so the
                       drawer would otherwise win the gesture. */
                  data-vaul-no-drag=""
                >
                  {isActive && (
                    <video controls src={`api/media/${m.file_path}`} />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="event-details-surface">
        <div className="event-details-header">
          <div className="event-details-identity">
            <Title className="event-details-title">
              {title}
              <EventCheck event={displayEvent} />
            </Title>
            <div className="event-details-meta">
              <span>
                {formatEventTime(
                  new Date(displayEvent.timestamp),
                  displayEvent.timestamp_precision,
                )}
              </span>
              {device && <span>{device.name}</span>}
              {isDeleted && (
                <StatusPill variant="off">
                  {t('event_details.deleted')}
                </StatusPill>
              )}
            </div>
          </div>

          <div className="event-details-actions">
            {position && (
              <span className="event-details-position">
                {position.index} / {position.total}
              </span>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  icon
                  title={t('event_details.more_actions')}
                  aria-label={t('event_details.more_actions')}
                >
                  <MoreVertical size={18} aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {menuHasEdit && (
                  /* Same rung as Advanced details below, so it takes
                     the same chevron: both walk you onto another
                     surface rather than doing something and closing. */
                  <DropdownMenuItem opensPage onSelect={() => onEdit()}>
                    <Pencil size={15} aria-hidden />
                    {t('common.edit')}
                  </DropdownMenuItem>
                )}
                {advancedSignal && (
                  /* Reads as a place rather than an action, so it
                     takes the chevron the pickers take. */
                  <DropdownMenuItem opensPage onSelect={() => onAdvanced()}>
                    <Waves size={15} aria-hidden />
                    {t('event_details.advanced_details')}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem opensPage onSelect={() => onHistory()}>
                  <History size={15} aria-hidden />
                  {t('event_history.title')}
                </DropdownMenuItem>
                {!isDeleted && hasLitterboxChartWeights && (
                  /* TODO: Hide for devices with visit annotation off — needs device context on the event (or similar) without an extra device fetch. */
                  <DropdownMenuItem
                    disabled={isAnalyzing}
                    onSelect={() => void handleAnalyze()}
                  >
                    <Calculator size={15} aria-hidden />
                    {t('event_details.analyze')}
                  </DropdownMenuItem>
                )}
                {!isDeleted && isVisit && deviceId !== null && (
                  <DropdownMenuItem
                    disabled={isReidentifying}
                    onSelect={() => void handleReidentify(deviceId)}
                  >
                    <ScanSearch size={15} aria-hidden />
                    {t('event_details.reidentify_later_visits_action')}
                  </DropdownMenuItem>
                )}
                {!isDeleted && downloadMediaPath != null && (
                  <DropdownMenuItem
                    onSelect={() => {
                      const link = document.createElement('a');
                      link.href = `api/media/${downloadMediaPath}`;
                      link.download =
                        downloadMediaPath.split('/').pop() || 'media';
                      link.click();
                    }}
                  >
                    <Download size={15} aria-hidden />
                    {t('event_details.download_media')}
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                {isDeleted ? (
                  <DropdownMenuItem
                    disabled={isRestoring}
                    onSelect={() => void handleRestore()}
                  >
                    <Undo2 size={15} aria-hidden />
                    {t('event_history.restore_action')}
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem tone="danger" onSelect={onDelete}>
                    <Trash2 size={15} aria-hidden />
                    {t('event_details.delete_event')}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <EventFacts facts={facts}>
          {catFact && !isCatOpen && <Fact fact={catFact} />}
          {catFact && isCatOpen && (
            <EventCatSelect
              fact={catFact}
              options={options}
              value={cause}
              disabled={isSavingCause}
              onPick={(value) => onPickCause(displayEvent, value)}
              onOpenPage={onOpenCausePage}
            />
          )}
        </EventFacts>

        {isCatUnconfirmed && displayEvent.attributed_by && (
          <EventWhoBand
            source={displayEvent.attributed_by}
            disabled={isSavingCause}
            onConfirm={() => onPickCause(displayEvent, cause)}
          />
        )}

        {isDeleted ? (
          <>
            {displayEvent.note && (
              <EventNote
                note={displayEvent.note}
                noteUpdatedAt={displayEvent.note_updated_at}
              />
            )}
            {attachments.length > 0 && (
              <EventAttachmentGrid attachments={attachments} />
            )}
          </>
        ) : (
          <>
            <EventNoteField
              note={displayEvent.note}
              noteUpdatedAt={displayEvent.note_updated_at}
              onSave={handleSaveNote}
              onDirtyChange={onNoteDirtyChange}
            />
            <EventAttachments
              eventId={displayEvent.id}
              attachments={attachments}
              onDirtyChange={onAttachmentsDirtyChange}
            />
          </>
        )}
      </div>
    </>
  );
};

export default EventReadPage;
