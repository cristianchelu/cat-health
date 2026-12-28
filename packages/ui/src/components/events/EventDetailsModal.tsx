import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { GetEventListItemDTO } from 'shared';

import { reidentifyLitterboxVisits } from '@/api/devices';
import { useDevices } from '@/hooks/queries/deviceQueries';
import {
  useUpdateEvent,
  useDeleteEvent,
  invalidateQueriesAfterEventPatch,
} from '@/hooks/queries/eventQueries';
import { useIsPhone } from '@/hooks/useIsPhone';
import { Button } from '@/components/ui/Button';
import { Sheet } from '@/components/ui/Sheet';
import { SheetPages } from '@/components/ui/SheetPages';
import { SelectPage } from '@/components/ui/SelectPage';
import { SwipePager, type SwipeStep } from '@/components/ui/SwipePager';
import { Checkbox } from '@/components/ui/form';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DiscardUnsavedDialog } from '@/components/ui/DiscardUnsavedDialog';
import {
  attributionFromEvent,
  attributionFromSelectValue,
  attributionSelectValue,
  attributionToPatch,
} from '@/lib/eventAttribution';

import EventAdvancedDetails from './EventAdvancedDetails';
import EventEditForm from './EventEditForm';
import EventReadPage from './EventReadPage';
import { useAttributionOptions } from './useAttributionOptions';
import { BROWSE_REUSE_MS, useEventDetail } from './useEventDetail';
import './EventDetailsModal.css';

/** The events on either side of the one shown. Earlier is -1, later is 1. */
export interface EventNeighbours {
  earlier?: GetEventListItemDTO;
  later?: GetEventListItemDTO;
  position?: { index: number; total: number };
  onStep: (step: SwipeStep) => void;
}

interface EventDetailsModalProps {
  /** A list row, without `raw_data`; the popup fetches the full event by id. */
  event: GetEventListItemDTO | null;
  isOpen: boolean;
  onClose: () => void;
  browse?: EventNeighbours;
}

/* The host clears its selection the moment the drawer closes, but the drawer
   still has an exit animation to play and needs something to play it with. */
const EventDetailsModal: React.FC<EventDetailsModalProps> = ({
  event,
  ...props
}) => {
  const [shownEvent, setShownEvent] = React.useState(event);
  if (event && event !== shownEvent) setShownEvent(event);
  if (!shownEvent) return null;
  return <EventPopup {...props} event={shownEvent} />;
};

/** Keys that belong to what has focus rather than to the popup. */
function ownsArrowKeys(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(
      'input, textarea, select, video, [role="slider"], [role="menu"], [role="listbox"], [role="alertdialog"], [contenteditable="true"]',
    ) !== null
  );
}

const EventPopup: React.FC<
  Omit<EventDetailsModalProps, 'event'> & { event: GetEventListItemDTO }
> = ({ event, isOpen, onClose, browse }) => {
  const { t } = useTranslation();
  const isPhone = useIsPhone();
  const queryClient = useQueryClient();
  const { data: devices } = useDevices({ staleTime: BROWSE_REUSE_MS });
  const {
    mutate: updateEvent,
    isPending: isUpdating,
    variables: updating,
  } = useUpdateEvent();
  const { mutate: deleteEventMutation, isPending: isDeleting } =
    useDeleteEvent();
  const { displayEvent, children, advancedSignal } = useEventDetail(
    event,
    isOpen,
  );
  const options = useAttributionOptions(displayEvent);

  const [showDeleteConfirm, setShowDeleteConfirm] = React.useState(false);
  const [reidentifyOnDelete, setReidentifyOnDelete] = React.useState(false);
  const [isEditing, setIsEditing] = React.useState(false);
  const [showAdvanced, setShowAdvanced] = React.useState(false);
  const [isPickingCause, setIsPickingCause] = React.useState(false);
  const editBackRef = React.useRef<(() => boolean) | null>(null);
  const [isNoteDirty, setIsNoteDirty] = React.useState(false);
  const [isEditDirty, setIsEditDirty] = React.useState(false);
  const [isAttachmentsDirty, setIsAttachmentsDirty] = React.useState(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = React.useState(false);

  /* Reset on arrival, never on the way out: the drawer is still sliding then,
     and would walk back down its own ladder in full view. */
  const [visit, setVisit] = React.useState({ open: isOpen, id: event.id });
  if (isOpen !== visit.open || (isOpen && event.id !== visit.id)) {
    if (isOpen) {
      setShowDeleteConfirm(false);
      setReidentifyOnDelete(false);
      setIsEditing(false);
      setShowAdvanced(false);
      setIsPickingCause(false);
      setIsNoteDirty(false);
      setIsEditDirty(false);
      setIsAttachmentsDirty(false);
      setShowDiscardConfirm(false);
    }
    setVisit({ open: isOpen, id: event.id });
  }

  const step = (direction: SwipeStep) => {
    if (!(direction === 1 ? browse?.later : browse?.earlier)) return;
    browse?.onStep(direction);
  };

  /** Answers who it was and nothing else: the type and readings stay unchecked. */
  const pickCause = (target: GetEventListItemDTO, value: string) => {
    updateEvent({
      eventId: target.id,
      data: attributionToPatch(attributionFromSelectValue(value)),
    });
  };

  const canDiscardCleanly = !isNoteDirty && !isEditDirty && !isAttachmentsDirty;
  const page = isEditing
    ? 'edit'
    : isPickingCause
      ? 'cause'
      : advancedSignal && showAdvanced
        ? 'advanced'
        : 'read';
  const canStep =
    isOpen && page === 'read' && canDiscardCleanly && !showDeleteConfirm;

  const onKey = React.useEffectEvent((e: KeyboardEvent) => {
    if (!canStep || e.defaultPrevented || ownsArrowKeys(e.target)) return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'ArrowRight') step(1);
  });
  React.useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const handleClose = () => {
    if (canDiscardCleanly) onClose();
    else setShowDiscardConfirm(true);
  };

  const handleDeleteConfirm = async () => {
    const deviceId = displayEvent.device_id;
    const after = displayEvent.timestamp;
    const shouldReidentify = reidentifyOnDelete;

    deleteEventMutation(displayEvent.id, {
      onSuccess: async () => {
        /* The popup stays mounted after it closes, so this dialog has to be
           closed too or it offers to delete the event twice. */
        setShowDeleteConfirm(false);
        setReidentifyOnDelete(false);
        if (shouldReidentify && deviceId != null) {
          await reidentifyLitterboxVisits(deviceId, after);
          invalidateQueriesAfterEventPatch(queryClient, displayEvent);
          await queryClient.invalidateQueries({
            queryKey: ['litterboxTrends'],
          });
        }
        onClose();
      },
    });
  };

  const readPage = (row: GetEventListItemDTO) => ({
    key: row.id,
    render: (isActive: boolean) => (
      <EventReadPage
        event={row}
        isActive={isActive && isOpen}
        position={row.id === event.id ? browse?.position : undefined}
        isSavingCause={isUpdating && updating?.eventId === row.id}
        onPickCause={pickCause}
        onOpenCausePage={() => setIsPickingCause(true)}
        onEdit={() => setIsEditing(true)}
        onAdvanced={() => setShowAdvanced(true)}
        onDelete={() => {
          setShowDeleteConfirm(true);
          setReidentifyOnDelete(false);
        }}
        onNoteDirtyChange={setIsNoteDirty}
        onAttachmentsDirtyChange={setIsAttachmentsDirty}
      />
    ),
  });

  const flank = (direction: SwipeStep) => {
    const label = t(
      direction === 1
        ? 'event_details.later_event_action'
        : 'event_details.earlier_event_action',
    );
    const Icon = direction === 1 ? ChevronRight : ChevronLeft;
    return (
      <Button
        type="button"
        variant="neutral"
        size="lg"
        icon
        className={
          direction === 1 ? 'event-details-later' : 'event-details-earlier'
        }
        title={label}
        aria-label={label}
        disabled={!(direction === 1 ? browse?.later : browse?.earlier)}
        onClick={() => step(direction)}
      >
        <Icon size={22} aria-hidden />
      </Button>
    );
  };

  return (
    <>
      <Sheet
        open={isOpen}
        onOpenChange={(open) => !open && handleClose()}
        /*
         * Phone: an unsaved note or edit takes the drag and the scrim off the
         * table — vaul cannot be vetoed after the fact, so the guard has to
         * be declared up front rather than answered when it fires.
         *
         * That leaves no way out of the drawer while one is open, which is
         * the point: the way out is the note's or the form's own Cancel,
         * which is on screen beside the work it would throw away. Desktop
         * keeps Escape and the scrim, which Radix does let us veto, so both
         * still route to the discard dialog.
         */
        dismissible={canDiscardCleanly}
        className="event-details-modal"
        onEscapeKeyDown={(escape) => {
          /* One rung at a time: out of a picker, then out of the form, and
             only from the read surface does Escape close the drawer.

             Gated on `isEditing` because the ref outlives the form: a scrim
             dismissal mid-picker leaves the last registered closure behind,
             and consulted off the edit surface it would swallow Escape for
             good. While editing it is always this mount's registration —
             the form registers on mount, before any Escape can arrive. */
          if (isEditing && editBackRef.current?.()) escape.preventDefault();
          else if (isEditing) {
            escape.preventDefault();
            setIsEditing(false);
          } else if (isPickingCause) {
            escape.preventDefault();
            setIsPickingCause(false);
          } else if (showAdvanced) {
            escape.preventDefault();
            setShowAdvanced(false);
          }
        }}
      >
        {/* The whole surface travels, stage included: it is one page turning
            into another, not a panel swapped under a fixed header. */}
        <div className="event-details-frame">
          <SheetPages page={page} depth={page === 'read' ? 0 : 1}>
            {advancedSignal && showAdvanced && !isEditing ? (
              <EventAdvancedDetails
                event={displayEvent}
                signal={advancedSignal}
                deviceName={
                  devices?.find((d) => d.id === displayEvent.device_id)?.name
                }
                onBack={() => setShowAdvanced(false)}
              />
            ) : isEditing ? (
              <EventEditForm
                event={displayEvent}
                eventChildren={children}
                onClose={() => setIsEditing(false)}
                registerBack={(back) => {
                  editBackRef.current = back;
                }}
                onDirtyChange={setIsEditDirty}
              />
            ) : isPickingCause ? (
              <SelectPage
                title={t('event_details.edit_cat_label')}
                options={options}
                value={attributionSelectValue(
                  attributionFromEvent(displayEvent),
                )}
                onBack={() => setIsPickingCause(false)}
                onSelect={(value) => {
                  setIsPickingCause(false);
                  pickCause(displayEvent, value);
                }}
              />
            ) : (
              <SwipePager
                current={readPage(event)}
                previous={browse?.earlier && readPage(browse.earlier)}
                next={browse?.later && readPage(browse.later)}
                onStep={step}
                disabled={!canStep}
              />
            )}
          </SheetPages>
        </div>
        {browse && !isPhone && page === 'read' && (
          <>
            {flank(-1)}
            {flank(1)}
          </>
        )}
      </Sheet>

      <DiscardUnsavedDialog
        open={showDiscardConfirm}
        onConfirm={() => {
          setShowDiscardConfirm(false);
          setIsNoteDirty(false);
          setIsEditDirty(false);
          setIsAttachmentsDirty(false);
          onClose();
        }}
        onCancel={() => setShowDiscardConfirm(false)}
      />

      <ConfirmDialog
        open={showDeleteConfirm}
        title={t('event_details.delete_visit')}
        description={t('event_details.confirm_delete_visit')}
        confirmLabel={t('event_details.delete_visit')}
        cancelLabel={t('common.cancel')}
        variant="danger"
        isConfirming={isDeleting}
        onConfirm={() => void handleDeleteConfirm()}
        onCancel={() => {
          setShowDeleteConfirm(false);
          setReidentifyOnDelete(false);
        }}
      >
        <Checkbox
          checked={reidentifyOnDelete}
          onCheckedChange={setReidentifyOnDelete}
          disabled={isDeleting || displayEvent.device_id == null}
          label={t('event_details.reidentify_later_visits')}
        />
      </ConfirmDialog>
    </>
  );
};

export default EventDetailsModal;
