import React from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Clock, Drumstick } from 'lucide-react';
import { usePetContext } from '@/hooks/context/usePetContext';
import {
  useEventList,
  type EventScope,
} from '@/hooks/queries/eventListQueries';
import { useDevices } from '@/hooks/queries/deviceQueries';
import { useDateWindowNavigation } from '@/hooks/useDateWindowNavigation';
import { useIsPhone } from '@/hooks/useIsPhone';
import {
  AppHeader,
  AppHeaderBar,
  AppHeaderRow,
} from '@/components/ui/AppHeader';
import PetSelector from '@/components/navigation/PetSelector';
import {
  PageMainAction,
  PageMainActionFab,
} from '@/components/ui/PageMainAction';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { DateNavigation } from '@/components/ui/DateNavigation';
import { LoadError } from '@/components/ui/LoadError';
import { Button } from '@/components/ui/Button';
import Timeline from '@/components/ui/Timeline';
import { EventTimelineItem, TimelineSkeleton } from '@/components/events';
import { useToast } from '@/hooks/context/useToast';
import EventDetailsModal from '@/components/events/EventDetailsModal';
import { useEventBrowse } from '@/components/events/useEventBrowse';
import EventFilterMenu from '@/components/events/EventFilterMenu';
import {
  NO_EVENT_FILTER,
  emptyEventsKey,
  passesEventFilter,
  type EventFilter,
} from '@/components/events/eventFilter';
import { isPetOverviewActivityEvent } from '@/components/events/eventTimelineRegistry';
import LogFoodSheet from '@/components/events/log-food/LogFoodSheet';

import WeightTrendCard from '@/pages/overview/components/WeightTrendCard';
import WaterConsumptionCard from '@/pages/overview/components/WaterConsumptionCard';
import FoodIntakeCard from '@/pages/overview/components/FoodIntakeCard';
import LitterboxVisitsCard from '@/pages/overview/components/LitterboxVisitsCard';

import './Overview.css';
import type { GetEventListItemDTO } from 'shared';

const JOURNAL_TYPES = ['litterbox_use', 'water_intake', 'food_intake'] as const;

const Overview: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isPhone = useIsPhone();
  const {
    pets,
    selectedPet,
    isLoading: isPetsLoading,
    isLoadingError: isPetsError,
  } = usePetContext();
  const { data: devices, isPending: isDevicesLoading } = useDevices();
  const petId = selectedPet?.id ?? 0;
  const showNoPetsEmpty = !isPetsLoading && !isPetsError && pets.length === 0;
  const showNoDevicesEmpty =
    pets.length > 0 && !isDevicesLoading && devices?.length === 0;
  const showWidgetGrid =
    !showNoPetsEmpty && !showNoDevicesEmpty && (!!selectedPet || isPetsLoading);
  const [showFoodModal, setShowFoodModal] = React.useState(false);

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
    owner: 'pet',
    id: petId,
    needsAttention: filter.needsAttention,
    deleted: filter.deleted,
  };
  const isShown = (event: GetEventListItemDTO) =>
    isPetOverviewActivityEvent(event) && passesEventFilter(event, filter);
  const { current, browse, open, openById, close } = useEventBrowse({
    scope,
    eventType: filter.eventType,
    includes: isShown,
    onDayChange: (day) =>
      setDateRange({ startDate: day, endDate: day, type: 'day' }),
  });

  const showToast = useToast();
  const openWeighIn = (eventId: number) => {
    openById(eventId).catch(() =>
      showToast({ text: t('common.could_not_load') }),
    );
  };

  const {
    data: eventsData,
    isPending: isLoading,
    isFetching,
    isLoadingError: isEventsError,
  } = useEventList(scope, dateRange, !!selectedPet);

  const shownEvents = eventsData?.data.filter(isShown) ?? [];
  const isActivityLoading = isPetsLoading || isLoading || isFetching;
  const showActivitySkeleton =
    (isPetsLoading || isLoading) && !eventsData?.data?.length;
  const showActivityOverlay = isActivityLoading;

  const dateNavigation = (
    <DateNavigation
      date={dateRange.startDate}
      onPrev={goToPreviousWindow}
      onNext={goToNextWindow}
      onReset={resetToCurrentWindow}
      isToday={isCurrentWindow}
    />
  );

  /*
   * Logging food is what this page is for, so it belongs in the header rather
   * than wedged into the Journal's own row, where it was elbowing the date
   * steppers. `PageMainActionFab` picks it up on a phone, where the header bar
   * is the pet strip and there is no actions slot to sit in.
   */
  const logFood = selectedPet ? () => setShowFoodModal(true) : undefined;

  return (
    <div className="page-overview">
      {/*
        On a phone the pet strip *is* the app bar: switching cat is the reason
        you come back to the top of this page, and a title row above it would
        only push it further from the thumb. Desktop keeps the title and leaves
        switching to the sidebar, where there is room for it.
      */}
      <AppHeader>
        <AppHeaderBar
          desktopOnly
          title={t('navigation.overview')}
          actions={
            logFood ? (
              <PageMainAction
                onClick={logFood}
                icon={Drumstick}
                label={t('overview.log_food')}
              />
            ) : null
          }
        />
        <AppHeaderRow>
          <PetSelector variant="mobile" />
        </AppHeaderRow>
      </AppHeader>

      {isPetsError && <LoadError />}
      <section className="widget-grid">
        {showNoPetsEmpty && (
          <div className="empty-state">
            <p>{t('overview.no_pets_found')}</p>
            <Button onClick={() => navigate('/settings/pets/new')}>
              {t('settings.add_pet')}
            </Button>
          </div>
        )}
        {showNoDevicesEmpty && (
          <div className="empty-state">
            <p>{t('overview.no_devices_found')}</p>
            <Button onClick={() => navigate('/settings/devices/new')}>
              {t('settings.add_device')}
            </Button>
          </div>
        )}
        {showWidgetGrid && (
          <WeightTrendCard
            petId={petId}
            isPending={isPetsLoading}
            onOpenEvent={openWeighIn}
          />
        )}
        {showWidgetGrid && (
          <WaterConsumptionCard petId={petId} isPending={isPetsLoading} />
        )}
        {showWidgetGrid && (
          <FoodIntakeCard petId={petId} isPending={isPetsLoading} />
        )}
        {showWidgetGrid && (
          <LitterboxVisitsCard petId={petId} isPending={isPetsLoading} />
        )}
      </section>
      {!showNoPetsEmpty && !isPetsError && (
        <section className="overview-activity">
          <SectionHeader
            icon={isPhone ? undefined : <Clock />}
            actions={
              <div className="overview-activity-actions">
                <EventFilterMenu
                  types={JOURNAL_TYPES.map((type) => ({
                    type,
                    label: t(`event_filter.type_option_${type}`),
                  }))}
                  value={filter}
                  onChange={setFilter}
                />
                {dateNavigation}
              </div>
            }
          >
            {t('overview.activity')}
          </SectionHeader>
          <div className="overview-timeline-container">
            <Timeline isLoading={showActivityOverlay}>
              {showActivitySkeleton && <TimelineSkeleton />}
              {!showActivityOverlay && shownEvents.length === 0 && (
                <li className="overview-empty-activity">
                  {isEventsError
                    ? t('common.could_not_load')
                    : t(emptyEventsKey(filter, 'overview.no_activity'))}
                </li>
              )}
              {shownEvents.map((event) => (
                <EventTimelineItem
                  key={event.id}
                  onClick={() => open(event, shownEvents)}
                  event={event}
                  showPet={filter.needsAttention}
                  showDevice={true}
                />
              ))}
            </Timeline>
          </div>
        </section>
      )}
      {logFood ? (
        <PageMainActionFab
          onClick={logFood}
          icon={Drumstick}
          label={t('overview.log_food')}
        />
      ) : null}
      {/*
       * Mounted whether or not they are open, because a drawer has to be on
       * screen to animate off it. Unmounting on close — which is what these
       * two used to do — cut the exit dead: drag past the dismiss point or tap
       * the scrim, and the sheet vanished mid-gesture instead of following the
       * thumb down.
       */}
      <EventDetailsModal
        isOpen={current !== null}
        event={current}
        onClose={close}
        browse={browse}
      />
      {selectedPet ? (
        <LogFoodSheet
          isOpen={showFoodModal}
          onClose={() => setShowFoodModal(false)}
          petId={selectedPet.id}
          petName={selectedPet.name}
          dateRange={dateRange}
        />
      ) : null}
    </div>
  );
};

export default Overview;
