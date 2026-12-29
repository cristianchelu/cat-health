import { isAxiosError } from 'axios';
import { useTranslation } from 'react-i18next';

import { useToast } from '@/hooks/context/useToast';
import { useStepEventHistory } from '@/hooks/queries/eventQueries';

interface SavedChange {
  text: string;
  eventId: number;
  /** The save to take back, as the server answered it; null offers no undo. */
  saveId: number | null;
}

/** Says what was just saved on an event and offers to take back that save and no other. */
export function useUndoToast() {
  const { t } = useTranslation();
  const showToast = useToast();
  const { mutateAsync: stepHistory } = useStepEventHistory();

  const undo = async (eventId: number, targetId: number) => {
    try {
      await stepHistory({ eventId, step: 'undo', targetId });
    } catch (error) {
      const wasRefused = isAxiosError(error) && error.response?.status === 409;
      showToast({
        text: t(
          wasRefused
            ? 'event_history.undo_refused_error'
            : 'event_history.step_error',
        ),
      });
    }
  };

  return ({ text, eventId, saveId }: SavedChange) => {
    if (saveId === null) return showToast({ text });
    showToast({
      text,
      action: {
        label: t('event_history.undo_action'),
        onAction: () => void undo(eventId, saveId),
      },
    });
  };
}
