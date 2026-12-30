import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { GetEventListItemDTO } from 'shared';

import { useToast } from '@/hooks/context/useToast';
import { useDevices } from '@/hooks/queries/deviceQueries';
import { useUpdateEvent, useDeleteEvent } from '@/hooks/queries/eventQueries';
import { useIsPhone } from '@/hooks/useIsPhone';
import { Button } from '@/components/ui/Button';
import { Sheet } from '@/components/ui/Sheet';
import { SheetPages } from '@/components/ui/SheetPages';
import { SelectPage } from '@/components/ui/SelectPage';
import { DiscardUnsavedDialog } from '@/components/ui/DiscardUnsavedDialog';
import {
  attributionFromEvent,
  attributionFromSelectValue,
  attributionSelectValue,
  attributionToPatch,
} from '@/lib/eventAttribution';

import EventAdvancedDetails from './EventAdvancedDetails';
import EventEditForm from './EventEditForm';
import EventHistoryPage from './EventHistoryPage';
import EventReadPage from './EventReadPage';
import { SwipePager, type SwipeStep } from './SwipePager';
import { useAttributionOptions } from './useAttributionOptions';
import { BROWSE_REUSE_MS, useEventDetail } from './useEventDetail';
import { useUndoToast } from './useUndoToast';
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

/** Where the popup is: the event itself, or a page opened from it. */
type PopupPage = 'read' | 'edit' | 'cause' | 'advanced' | 'history';

const EventPopup: React.FC<
  Omit<EventDetailsModalProps, 'event'> & { event: GetEventListItemDTO }
> = ({ event, isOpen, onClose, browse }) => {
  const { t } = useTranslation();
  const isPhone = useIsPhone();
  const showToast = useToast();
  const showUndoToast = useUndoToast();
  const { data: devices } = useDevices({ staleTime: BROWSE_REUSE_MS });
  const {
    mutateAsync: updateEvent,
    isPending: isUpdating,
    variables: updating,
  } = useUpdateEvent();
  const {
    mutateAsync: deleteEvent,
    isPending: isDeleting,
    variables: deletingId,
  } = useDeleteEvent();
  const { displayEvent, children, advancedSignal } = useEventDetail(
    event,
    isOpen,
  );
  const options = useAttributionOptions(displayEvent);

  const [openPage, setOpenPage] = React.useState<PopupPage>('read');
  const editBackRef = React.useRef<(() => boolean) | null>(null);
  const [isNoteDirty, setIsNoteDirty] = React.useState(false);
  const [isEditDirty, setIsEditDirty] = React.useState(false);
  const [isAttachmentsDirty, setIsAttachmentsDirty] = React.useState(false);
  /** What waits for the word on unsaved work. */
  const [askingBefore, setAskingBefore] = React.useState<
    'close' | 'delete' | null
  >(null);

  /* Reset on arrival, never on the way out: the drawer is still sliding then,
     and would walk back down its own ladder in full view. */
  const [visit, setVisit] = React.useState({ open: isOpen, id: event.id });
  if (isOpen !== visit.open || (isOpen && event.id !== visit.id)) {
    if (isOpen) {
      setOpenPage('read');
      setIsNoteDirty(false);
      setIsEditDirty(false);
      setIsAttachmentsDirty(false);
      setAskingBefore(null);
    }
    setVisit({ open: isOpen, id: event.id });
  }

  /** The event on screen now, for an answer that comes once the person moved on. */
  const shownIdRef = React.useRef<number | null>(null);
  React.useEffect(() => {
    shownIdRef.current = isOpen ? event.id : null;
    return () => {
      shownIdRef.current = null;
    };
  }, [event.id, isOpen]);

  const step = (direction: SwipeStep) => {
    if (!(direction === 1 ? browse?.later : browse?.earlier)) return;
    browse?.onStep(direction);
  };

  const showFailure = () => showToast({ text: t('event_history.step_error') });

  /** Answers who it was and nothing else: the type and readings stay unchecked. */
  const pickCause = async (target: GetEventListItemDTO, value: string) => {
    const isSame =
      value === attributionSelectValue(attributionFromEvent(target));
    const name =
      value === 'unknown'
        ? t('event_details.fact_cat_unidentified')
        : options.find((option) => option.value === value)?.label;
    try {
      const { save_id } = await updateEvent({
        eventId: target.id,
        data: attributionToPatch(attributionFromSelectValue(value)),
      });
      showUndoToast({
        text: isSame
          ? t('event_history.confirmed')
          : t('event_history.now', { name }),
        eventId: target.id,
        saveId: save_id,
      });
    } catch {
      showFailure();
    }
  };

  const canDiscardCleanly = !isNoteDirty && !isEditDirty && !isAttachmentsDirty;
  const page = openPage === 'advanced' && !advancedSignal ? 'read' : openPage;
  const backToEvent = () => setOpenPage('read');
  const canStep = isOpen && page === 'read' && canDiscardCleanly;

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
    else setAskingBefore('close');
  };

  const deleteShownEvent = async () => {
    const eventId = displayEvent.id;
    if (isDeleting && deletingId === eventId) return;
    try {
      const { save_id } = await deleteEvent(eventId);
      showUndoToast({
        text: t('event_history.deleted'),
        eventId,
        saveId: save_id,
      });
      if (shownIdRef.current === eventId) onClose();
    } catch {
      showFailure();
    }
  };

  const readPage = (row: GetEventListItemDTO) => ({
    key: row.id,
    render: (isActive: boolean) => (
      <EventReadPage
        event={row}
        isActive={isActive && isOpen}
        position={row.id === event.id ? browse?.position : undefined}
        isSavingCause={isUpdating && updating?.eventId === row.id}
        onPickCause={(target, value) => void pickCause(target, value)}
        onOpenCausePage={() => setOpenPage('cause')}
        onEdit={() => setOpenPage('edit')}
        onAdvanced={() => setOpenPage('advanced')}
        onHistory={() => setOpenPage('history')}
        onDelete={() => {
          if (canDiscardCleanly) void deleteShownEvent();
          else setAskingBefore('delete');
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

  const renderPage = () => {
    if (page === 'advanced' && advancedSignal) {
      return (
        <EventAdvancedDetails
          event={displayEvent}
          signal={advancedSignal}
          deviceName={
            devices?.find((d) => d.id === displayEvent.device_id)?.name
          }
          onBack={backToEvent}
        />
      );
    }
    if (page === 'history') {
      return <EventHistoryPage event={displayEvent} onBack={backToEvent} />;
    }
    if (page === 'edit') {
      return (
        <EventEditForm
          event={displayEvent}
          eventChildren={children}
          onClose={backToEvent}
          registerBack={(back) => {
            editBackRef.current = back;
          }}
          onDirtyChange={setIsEditDirty}
        />
      );
    }
    if (page === 'cause') {
      return (
        <SelectPage
          title={t('event_details.edit_cat_label')}
          options={options}
          value={attributionSelectValue(attributionFromEvent(displayEvent))}
          onBack={backToEvent}
          onSelect={(value) => {
            backToEvent();
            void pickCause(displayEvent, value);
          }}
        />
      );
    }
    return (
      <SwipePager
        current={readPage(event)}
        previous={browse?.earlier && readPage(browse.earlier)}
        next={browse?.later && readPage(browse.later)}
        onStep={step}
        disabled={!canStep}
      />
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

             Gated on the edit page because the ref outlives the form: a scrim
             dismissal mid-picker leaves the last registered closure behind,
             and consulted off the edit surface it would swallow Escape for
             good. While editing it is always this mount's registration —
             the form registers on mount, before any Escape can arrive. */
          if (page === 'read') return;
          escape.preventDefault();
          if (page === 'edit' && editBackRef.current?.()) return;
          backToEvent();
        }}
      >
        {/* The whole surface travels, stage included: it is one page turning
            into another, not a panel swapped under a fixed header. */}
        <div className="event-details-frame">
          <SheetPages page={page} depth={page === 'read' ? 0 : 1}>
            {renderPage()}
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
        open={askingBefore !== null}
        onConfirm={() => {
          setAskingBefore(null);
          setIsNoteDirty(false);
          setIsEditDirty(false);
          setIsAttachmentsDirty(false);
          if (askingBefore === 'delete') void deleteShownEvent();
          else onClose();
        }}
        onCancel={() => setAskingBefore(null)}
      />
    </>
  );
};

export default EventDetailsModal;
