import * as React from 'react';
import { BadgeCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { EventCheckState } from 'shared';
import { cn } from '@/lib/utils';
import './EventCheckMark.css';

const LABEL_KEY = {
  'pet-identified': 'overview.check_mark_label_pet_identified',
  reviewed: 'overview.check_mark_label_reviewed',
} as const;

interface EventCheckMarkProps {
  state: Exclude<EventCheckState, 'none'>;
  className?: string;
}

const EventCheckMark: React.FC<EventCheckMarkProps> = ({
  state,
  className,
}) => {
  const { t } = useTranslation();
  const label = t(LABEL_KEY[state]);

  return (
    <span
      className={cn('event-check-mark', state, className)}
      title={label}
      aria-label={label}
    >
      <BadgeCheck aria-hidden />
    </span>
  );
};

export default EventCheckMark;
