import * as React from 'react';
import { eventCheckState, type GetEventListItemDTO } from 'shared';
import EventCheckMark from './EventCheckMark';

interface EventCheckProps {
  event: Pick<
    GetEventListItemDTO,
    'pet_id' | 'attributed_by' | 'human_reviewed'
  >;
  /** Replaces the reviewed mark, for an event with a richer notion of reviewed. */
  reviewedMark?: React.ReactNode;
  className?: string;
}

/** The mark `eventCheckState` gives the event, or nothing. */
const EventCheck: React.FC<EventCheckProps> = ({
  event,
  reviewedMark,
  className,
}) => {
  const state = eventCheckState(event);
  if (state === 'none') return null;
  if (state === 'reviewed' && reviewedMark) return reviewedMark;
  return <EventCheckMark state={state} className={className} />;
};

export default EventCheck;
