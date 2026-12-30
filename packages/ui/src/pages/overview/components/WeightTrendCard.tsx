import React from 'react';
import { useTranslation } from 'react-i18next';
import { formatRelative } from 'date-fns';
import { usePetWeightTrends } from '@/hooks/queries/petQueries';
import {
  useRegionalPreferences,
  useFormatters,
} from '@/hooks/context/useRegionalPreferences';
import { formatCalendarDate } from '@/lib/utils';
import {
  targetSide,
  weightTrend,
  weightTrendTone,
  type WeightTarget,
} from '../weightTrendModel';
import WeightTrendCardView, {
  type WeightTrendCardState,
} from './WeightTrendCardView';

interface WeightTrendCardProps {
  petId: number;
  isPending?: boolean;
}

const WEIGHT_PLACEHOLDER = '-.-- kg';

const WeightTrendCard: React.FC<WeightTrendCardProps> = ({
  petId,
  isPending = false,
}) => {
  const { t } = useTranslation();
  const { timezone } = useRegionalPreferences();
  const { formatDate, formatNumber } = useFormatters();
  const {
    data: weightData,
    isPending: isQueryLoading,
    isLoadingError,
  } = usePetWeightTrends(petId, 15);
  const isLoading = isQueryLoading || isPending;

  let state: WeightTrendCardState;
  if (!isLoading && isLoadingError) {
    state = { status: 'error' };
  } else if (!isLoading && weightData?.points.length === 0) {
    state = { status: 'empty' };
  } else if (isLoading || !weightData) {
    state = { status: 'loading' };
  } else {
    const points = weightData.points;
    const rangeEnd = new Date(weightData.rangeEnd).getTime();
    const todayKey = formatCalendarDate(new Date(), timezone);
    const todayPoint = points.find((point) => point.date === todayKey);
    const latestPoint = points[points.length - 1];

    const lastPoint = todayPoint ?? latestPoint;
    const target: WeightTarget | null =
      weightData.targetWeight === null
        ? null
        : {
            weight: weightData.targetWeight,
            side: targetSide(lastPoint.weight, weightData.targetWeight),
          };

    const formatWeight = (weight: number) =>
      `${formatNumber(weight / 1000, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })} kg`;

    const formatDifference = (difference: number) => {
      const grams = Math.round(difference / 10) * 10;
      return grams < 1000 ? `${formatNumber(grams)} g` : formatWeight(grams);
    };

    const targetLabelOf = ({ weight, side }: WeightTarget) => {
      if (side === 'on') return t('overview.weight_on_target');
      const amount = formatDifference(Math.abs(lastPoint.weight - weight));
      return side === 'over'
        ? t('overview.weight_over_target', { amount })
        : t('overview.weight_under_target', { amount });
    };

    const isWeightKnown = weightData.todayTracked;
    const headerWeightLabel = isWeightKnown
      ? formatWeight(lastPoint.weight)
      : null;
    const targetLabel = isWeightKnown && target ? targetLabelOf(target) : null;

    const timeLabelOf = () => {
      const weighedAt = new Date(lastPoint.timestamp);
      if (!todayPoint) return formatDate(weighedAt, 'short');
      // Next to the target, a time is only worth the room when it is not today's.
      return targetLabel ? null : formatRelative(weighedAt, new Date());
    };

    state = {
      status: 'data',
      points,
      rangeEnd,
      // Day-resolution litterbox-outage/pet-away gaps — the same whole-day
      // buckets that drive `todayTracked`, so a stale day renders as one hatch
      // block instead of fragmented hour-by-hour blips.
      untrackedIntervals: weightData.untrackedDayIntervals,
      trend: weightTrend(points[0], latestPoint),
      trendTone: weightTrendTone(points[0], latestPoint, target?.side ?? null),
      target,
      headerWeightLabel,
      targetLabel,
      timeLabel: timeLabelOf(),
    };
  }

  return (
    <WeightTrendCardView
      state={state}
      errorLabel={t('common.could_not_load')}
      emptyLabel={t('overview.no_weight_data')}
      placeholder={WEIGHT_PLACEHOLDER}
    />
  );
};

export default WeightTrendCard;
