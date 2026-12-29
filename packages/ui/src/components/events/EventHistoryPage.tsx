import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Redo2, Undo2 } from 'lucide-react';
import type { GetEventListItemDTO } from 'shared';

import { Button } from '@/components/ui/Button';
import { EmptyState, LoadingState } from '@/components/ui/PageState';
import { SheetPageFrame } from '@/components/ui/SheetPageFrame';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import {
  useEventHistory,
  useStepEventHistory,
} from '@/hooks/queries/eventQueries';
import { EVENT_TITLE_KEYS } from '@/lib/eventLabels';
import EventHistoryTimeline from './EventHistoryTimeline';
import { useEventHistoryRows } from './useEventHistoryRows';

interface EventHistoryPageProps {
  event: GetEventListItemDTO;
  onBack: () => void;
}

/** What was said and done about an event, with the way back through a person's saves. */
const EventHistoryPage: React.FC<EventHistoryPageProps> = ({
  event,
  onBack,
}) => {
  const { t } = useTranslation();
  const { formatEventTime } = useFormatters();
  const { data: history, isError } = useEventHistory(event.id);
  const {
    mutate: stepHistory,
    isPending: isStepping,
    isError: isRefused,
  } = useStepEventHistory();
  const rows = useEventHistoryRows(event, history?.lines ?? []);

  const stepButton = (
    step: 'undo' | 'redo',
    targetId: number | null,
    icon: React.ReactNode,
  ) => {
    const label = t(`event_history.${step}_action`);
    return (
      <Button
        type="button"
        variant="ghost"
        icon
        title={label}
        aria-label={label}
        disabled={targetId === null || isStepping}
        onClick={() => {
          if (targetId === null) return;
          stepHistory({ eventId: event.id, step, targetId });
        }}
      >
        {icon}
      </Button>
    );
  };
  const hasSaves =
    history !== undefined &&
    (history.undo_id !== null || history.redo_id !== null);

  return (
    <SheetPageFrame
      title={t('event_history.title')}
      subtitle={`${t(EVENT_TITLE_KEYS[event.data.type])} · ${formatEventTime(
        new Date(event.timestamp),
        event.timestamp_precision,
      )}`}
      onBack={onBack}
      actions={
        hasSaves && (
          <>
            {stepButton(
              'undo',
              history.undo_id,
              <Undo2 size={18} aria-hidden />,
            )}
            {stepButton(
              'redo',
              history.redo_id,
              <Redo2 size={18} aria-hidden />,
            )}
          </>
        )
      }
    >
      {isRefused && (
        <EmptyState tone="error" message={t('event_history.step_error')} />
      )}
      {history && <EventHistoryTimeline rows={rows} />}
      {!history && isError && (
        <EmptyState tone="error" message={t('event_history.load_error')} />
      )}
      {!history && !isError && <LoadingState />}
    </SheetPageFrame>
  );
};

export default EventHistoryPage;
