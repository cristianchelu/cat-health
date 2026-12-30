import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { LitterboxTrendsResponseDTO } from 'shared';
import { usePetContext } from '@/hooks/context/usePetContext';
import { usePetLitterboxTrends } from '@/hooks/queries/petQueries';
import { useDateWindowNavigation } from '@/hooks/useDateWindowNavigation';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { daysToUntrackedIntervals } from '@/lib/untrackedIntervals';
import { LoadError } from '@/components/ui/LoadError';
import { EmptyState, LoadingState } from '@/components/ui/PageState';
import { DateNavigation } from '@/components/ui/DateNavigation';
import { SectionHeader } from '@/components/ui/SectionHeader';
import {
  AppHeader,
  AppHeaderBar,
  AppHeaderRow,
} from '@/components/ui/AppHeader';
import PetSelector from '@/components/navigation/PetSelector';
import { Card, CardContent } from '@/components/ui/Card';
import {
  LitterboxMetricChart,
  LitterboxTrendGrid,
  type LitterboxMetricChartSeries,
} from '@/components/litterbox';
import './LitterboxDetails.css';

type TrendEvent = LitterboxTrendsResponseDTO['days'][number]['events'][number];

const URINATION_COLOR = 'var(--color-litterbox-urination)';
const DEFECATION_COLOR = 'var(--color-litterbox-defecation)';

function chartPointsToSeries(
  points: Array<{
    timestamp: string;
    value: number;
    straining?: boolean;
  }>,
  id: string,
  label: string,
  color: string,
): LitterboxMetricChartSeries {
  return {
    id,
    label,
    color,
    points,
  };
}

function eventHasUrination(event: TrendEvent): boolean {
  return event.type === 'urination' || event.type === 'both';
}

function eventHasDefecation(event: TrendEvent): boolean {
  return event.type === 'defecation' || event.type === 'both';
}

function hoursBetweenEventsToSeries(
  events: TrendEvent[],
  predicate: (event: TrendEvent) => boolean,
  id: string,
  label: string,
  color: string,
): LitterboxMetricChartSeries {
  const sortedEvents = events
    .filter(predicate)
    .slice()
    .sort(
      (a, b) =>
        new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
    );

  return {
    id,
    label,
    color,
    points: sortedEvents.slice(1).map((event, index) => {
      const previous = sortedEvents[index];
      const hours =
        (new Date(event.timestamp).getTime() -
          new Date(previous.timestamp).getTime()) /
        3_600_000;
      return {
        timestamp: event.timestamp,
        value: hours,
        straining: event.straining,
      };
    }),
  };
}

const LitterboxDetails: React.FC = () => {
  const { t } = useTranslation();
  const { dateFnsLocale, timezone } = useFormatters();
  const {
    selectedPet,
    isLoading: isPetsLoading,
    isLoadingError: isPetsError,
  } = usePetContext();
  const {
    dateRange,
    startTime,
    endTime,
    isCurrentWindow,
    goToPreviousWindow,
    goToNextWindow,
    resetToCurrentWindow,
  } = useDateWindowNavigation({ days: 30 });

  const {
    data,
    isPending: isLoading,
    isFetching,
    isLoadingError,
  } = usePetLitterboxTrends(
    selectedPet?.id ?? 0,
    { startTime, endTime, detail: true },
    !!selectedPet,
  );

  const rangeActions = (
    <DateNavigation
      date={dateRange.startDate}
      endDate={dateRange.endDate}
      onPrev={goToPreviousWindow}
      onNext={goToNextWindow}
      onReset={resetToCurrentWindow}
      isToday={isCurrentWindow}
    />
  );

  const header = (
    <AppHeader className="litterbox-details-header">
      <AppHeaderBar
        back={{ to: '/', label: t('navigation.overview') }}
        title={t('litterbox_details.title')}
        actions={selectedPet && rangeActions}
        /* A date range and two steppers do not fit beside the title. */
        actionsOwnRow
      />
      {/*
        A detail page, so it keeps its title bar — but the pet strip still
        rides along underneath, because the numbers on this page are one cat's
        and switching is how you compare them.
      */}
      <AppHeaderRow>
        <PetSelector variant="mobile" />
      </AppHeaderRow>
    </AppHeader>
  );

  if (!selectedPet) {
    const placeholder = () => {
      if (isPetsLoading) return <LoadingState />;
      if (isPetsError) return <LoadError />;
      return <EmptyState message={t('common.no_pets_found')} />;
    };
    return (
      <div className="page-litterbox-details">
        {header}
        {placeholder()}
      </div>
    );
  }

  if (isLoadingError) {
    return (
      <div className="page-litterbox-details">
        {header}
        <LoadError />
      </div>
    );
  }

  const analytics = data?.analytics;
  const allEvents = data?.days.flatMap((day) => day.events) ?? [];
  const untrackedIntervals = daysToUntrackedIntervals(
    data?.days ?? [],
    timezone,
  );

  const urinationIntervalSeries = hoursBetweenEventsToSeries(
    allEvents,
    eventHasUrination,
    'hours-between-urination',
    t('overview.urination'),
    URINATION_COLOR,
  );
  const defecationIntervalSeries = hoursBetweenEventsToSeries(
    allEvents,
    eventHasDefecation,
    'hours-between-defecation',
    t('overview.defecation'),
    DEFECATION_COLOR,
  );
  const chartTimeRange = { startTime, endTime };

  return (
    <div className="page-litterbox-details">
      {header}

      <section className="litterbox-details-chart-grid">
        <section className="litterbox-details-chart-section litterbox-details-chart-section--wide">
          <SectionHeader className="litterbox-details-chart-header">
            {t('litterbox_details.timeline')}
          </SectionHeader>
          <Card
            className="litterbox-details-chart-card"
            isLoading={isFetching || isLoading}
          >
            <CardContent className="litterbox-details-chart-body">
              <div className="litterbox-details-dot-timeline">
                <LitterboxTrendGrid
                  days={data?.days ?? []}
                  showColumnLabels
                  locale={dateFnsLocale}
                />
              </div>
            </CardContent>
          </Card>
        </section>
        <section className="litterbox-details-chart-section">
          <SectionHeader className="litterbox-details-chart-header">
            {t('litterbox_details.urination_frequency')}
          </SectionHeader>
          <Card className="litterbox-details-chart-card">
            <CardContent className="litterbox-details-chart-body">
              <LitterboxMetricChart
                title={t('litterbox_details.urination_frequency')}
                unit={t('litterbox_details.hours_between')}
                emptyLabel={t('litterbox_details.no_chart_data')}
                timeRange={chartTimeRange}
                untrackedIntervals={untrackedIntervals}
                locale={dateFnsLocale}
                series={[urinationIntervalSeries]}
              />
            </CardContent>
          </Card>
        </section>
        <section className="litterbox-details-chart-section">
          <SectionHeader className="litterbox-details-chart-header">
            {t('litterbox_details.defecation_frequency')}
          </SectionHeader>
          <Card className="litterbox-details-chart-card">
            <CardContent className="litterbox-details-chart-body">
              <LitterboxMetricChart
                title={t('litterbox_details.defecation_frequency')}
                unit={t('litterbox_details.hours_between')}
                emptyLabel={t('litterbox_details.no_chart_data')}
                timeRange={chartTimeRange}
                untrackedIntervals={untrackedIntervals}
                locale={dateFnsLocale}
                series={[defecationIntervalSeries]}
              />
            </CardContent>
          </Card>
        </section>
        <section className="litterbox-details-chart-section">
          <SectionHeader className="litterbox-details-chart-header">
            {t('litterbox_details.urination_duration_chart')}
          </SectionHeader>
          <Card className="litterbox-details-chart-card">
            <CardContent className="litterbox-details-chart-body">
              <LitterboxMetricChart
                title={t('litterbox_details.urination_duration_chart')}
                unit={t('litterbox_details.seconds')}
                emptyLabel={t('litterbox_details.no_chart_data')}
                timeRange={chartTimeRange}
                untrackedIntervals={untrackedIntervals}
                locale={dateFnsLocale}
                series={
                  analytics
                    ? [
                        chartPointsToSeries(
                          analytics.urinationDurationPoints,
                          'urination-duration',
                          t('overview.urination'),
                          URINATION_COLOR,
                        ),
                      ]
                    : []
                }
              />
            </CardContent>
          </Card>
        </section>
        <section className="litterbox-details-chart-section">
          <SectionHeader className="litterbox-details-chart-header">
            {t('litterbox_details.defecation_duration_chart')}
          </SectionHeader>
          <Card className="litterbox-details-chart-card">
            <CardContent className="litterbox-details-chart-body">
              <LitterboxMetricChart
                title={t('litterbox_details.defecation_duration_chart')}
                unit={t('litterbox_details.seconds')}
                emptyLabel={t('litterbox_details.no_chart_data')}
                timeRange={chartTimeRange}
                untrackedIntervals={untrackedIntervals}
                locale={dateFnsLocale}
                series={
                  analytics
                    ? [
                        chartPointsToSeries(
                          analytics.defecationDurationPoints,
                          'defecation-duration',
                          t('overview.defecation'),
                          DEFECATION_COLOR,
                        ),
                      ]
                    : []
                }
              />
            </CardContent>
          </Card>
        </section>
      </section>
    </div>
  );
};

export default LitterboxDetails;
