import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Drumstick } from 'lucide-react';
import type { EventComponentProps } from './types';
import EventDuration from './meta/EventDuration';
import EventFood from './meta/EventFood';
import TimelineEventShell from './TimelineEventShell';

const FoodEvent: React.FC<EventComponentProps> = (props) => {
  const { t } = useTranslation();
  const { event } = props;
  if (event.data.type !== 'food_intake') return null;
  const foodData = event.data;

  const foodId = foodData.food_id;
  // Scale-less feeders report no grams — the eating duration is the signal, so
  // leave the headline value empty and surface the time as meta instead.
  const value =
    typeof foodData.amount === 'number' ? `${foodData.amount}g` : undefined;

  return (
    <TimelineEventShell
      {...props}
      icon={<Drumstick aria-hidden />}
      iconColor="var(--color-food)"
      value={value}
      valueVariant="success"
      title={t('overview.food_intake')}
    >
      {typeof foodData.duration === 'number' && (
        <EventDuration duration={foodData.duration} />
      )}
      {foodId != null && <EventFood foodId={foodId} />}
    </TimelineEventShell>
  );
};

export default FoodEvent;
