import React from 'react';
import { useTranslation } from 'react-i18next';
import { formatRelative } from 'date-fns';
import type { SuddenWeightChangeDTO } from 'shared';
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
  type WeightAlarm,
  type WeightTrendCardState,
} from './WeightTrendCardView';

interface WeightTrendCardProps {
  petId: number;
  isPending?: boolean;
  /** Opens the event a sudden change was weighed on. */
  onOpenEvent: (eventId: number) => void;
}

const WEIGHT_PLACEHOLDER = '-.-- kg';

const WeightTrendCard: React.FC<WeightTrendCardProps> = ({
  petId,
  isPending = false,
  onOpenEvent,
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
    const lastPoint = points[points.length - 1];
    const isFromToday =
      lastPoint.date === formatCalendarDate(new Date(), timezone);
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

    const { suddenChange } = weightData;
    const isLoss =
      suddenChange !== null && lastPoint.weight < suddenChange.referenceWeight;

    const alarmOf = ({
      eventId,
      since,
    }: SuddenWeightChangeDTO): WeightAlarm => {
      return {
        direction: isLoss ? 'down' : 'up',
        since: new Date(since).getTime(),
        label: isLoss
          ? t('overview.sudden_weight_loss')
          : t('overview.sudden_weight_gain'),
        onOpen: () => onOpenEvent(eventId),
      };
    };

    const changeLabelOf = ({ referenceWeight }: SuddenWeightChangeDTO) => {
      const amount = formatDifference(
        Math.abs(lastPoint.weight - referenceWeight),
      );
      return isLoss
        ? t('overview.weight_lost', { amount })
        : t('overview.weight_gained', { amount });
    };

    const isWeightKnown = weightData.todayTracked;
    const headerWeightLabel = isWeightKnown
      ? formatWeight(lastPoint.weight)
      : null;
    const differenceLabelOf = () => {
      if (!isWeightKnown) return null;
      if (suddenChange) return changeLabelOf(suddenChange);
      return target && targetLabelOf(target);
    };
    const differenceLabel = differenceLabelOf();

    const timeLabelOf = () => {
      const weighedAt = new Date(lastPoint.timestamp);
      if (!isFromToday) return formatDate(weighedAt, 'short');
      // Next to a difference, a time is only worth the room when it is not today's.
      return differenceLabel ? null : formatRelative(weighedAt, new Date());
    };

    state = {
      status: 'data',
      points,
      rangeEnd,
      // Day-resolution litterbox-outage/pet-away gaps — the same whole-day
      // buckets that drive `todayTracked`, so a stale day renders as one hatch
      // block instead of fragmented hour-by-hour blips.
      untrackedIntervals: weightData.untrackedDayIntervals,
      trend: weightTrend(points[0], lastPoint),
      trendTone: weightTrendTone(points[0], lastPoint, target?.side ?? null),
      target,
      alarm: suddenChange && alarmOf(suddenChange),
      headerWeightLabel,
      differenceLabel,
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
