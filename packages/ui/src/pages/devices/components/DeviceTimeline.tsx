import * as React from 'react';
import { useTranslation } from 'react-i18next';
import Timeline from '@/components/ui/Timeline';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { DateNavigation } from '@/components/ui/DateNavigation';
import { EmptyState } from '@/components/ui/PageState';
import {
  useEventList,
  type EventScope,
} from '@/hooks/queries/eventListQueries';
import { useDateWindowNavigation } from '@/hooks/useDateWindowNavigation';
import { EventTimelineItem, TimelineSkeleton } from '@/components/events';
import { isDeviceTimelineEvent } from '@/components/events/eventTimelineRegistry';
import './DeviceTimeline.css';
import EventDetailsModal from '@/components/events/EventDetailsModal';
import EventFilterMenu from '@/components/events/EventFilterMenu';
import {
  NO_EVENT_FILTER,
  passesEventFilter,
  type EventFilter,
  type FilterableEventType,
} from '@/components/events/eventFilter';
import { useEventBrowse } from '@/components/events/useEventBrowse';
import { EVENT_TITLE_KEYS } from '@/lib/eventLabels';
import type {
  DeviceType,
  GetDeviceResponseDTO,
  GetEventListItemDTO,
} from 'shared';

/** What each kind of device records, besides its own comings and goings. */
const DEVICE_EVENT_TYPES: Record<DeviceType, readonly FilterableEventType[]> = {
  litterbox: ['litterbox_use', 'litterbox_maintenance'],
  feeder: ['food_intake', 'food_served'],
  water_fountain: ['water_intake'],
  camera: [],
};

interface DeviceTimelineProps {
  device: Pick<GetDeviceResponseDTO, 'id' | 'type'>;
}

const DeviceTimeline: React.FC<DeviceTimelineProps> = ({ device }) => {
  const { t } = useTranslation();
  const {
    dateRange,
    setDateRange,
    isCurrentWindow,
    goToPreviousWindow,
    goToNextWindow,
    resetToCurrentWindow,
  } = useDateWindowNavigation({ days: 1 });
  const [filter, setFilter] = React.useState<EventFilter>(NO_EVENT_FILTER);
  const scope: EventScope = {
    owner: 'device',
    id: device.id,
    needsAttention: filter.needsAttention,
  };
  const isShown = (event: GetEventListItemDTO) =>
    isDeviceTimelineEvent(event) && passesEventFilter(event, filter);
  const { current, browse, open, close } = useEventBrowse({
    scope,
    eventType: filter.eventType,
    includes: isShown,
    onDayChange: (day) =>
      setDateRange({ startDate: day, endDate: day, type: 'day' }),
  });
  const {
    data: events,
    isLoading,
    isFetching,
    error,
  } = useEventList(scope, dateRange);

  const shownEvents = events?.data.filter(isShown) ?? [];
  const eventTypes = DEVICE_EVENT_TYPES[device.type];

  return (
    <div className="device-timeline">
      <SectionHeader
        actions={
          <div className="device-timeline-actions">
            {eventTypes.length > 0 && (
              <EventFilterMenu
                types={eventTypes.map((type) => ({
                  type,
                  label: t(EVENT_TITLE_KEYS[type]),
                }))}
                value={filter}
                onChange={setFilter}
              />
            )}
            <DateNavigation
              date={dateRange.startDate}
              onPrev={goToPreviousWindow}
              onNext={goToNextWindow}
              onReset={resetToCurrentWindow}
              isToday={isCurrentWindow}
            />
          </div>
        }
      ></SectionHeader>

      <div className="device-timeline-content">
        {error && (
          <EmptyState
            tone="error"
            message={t('devices.error_loading_events')}
          />
        )}

        {!error && (
          <Timeline isLoading={isFetching}>
            {isLoading && <TimelineSkeleton />}
            {!isFetching && shownEvents.length === 0 && (
              <li className="device-timeline-empty">
                <p>
                  {t(
                    filter.needsAttention
                      ? 'event_filter.no_attention'
                      : 'devices.no_events_for_device',
                  )}
                </p>
              </li>
            )}
            {shownEvents.map((event) => (
              <EventTimelineItem
                key={event.id}
                onClick={() => open(event, shownEvents)}
                event={event}
                showPet={true}
                showDevice={false}
              />
            ))}
          </Timeline>
        )}
      </div>
      <EventDetailsModal
        isOpen={current !== null}
        event={current}
        onClose={close}
        browse={browse}
      />
    </div>
  );
};

export { DeviceTimeline };
