import * as React from 'react';
import { BadgeCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { EventCheckState } from 'shared';

const LABEL_KEY = {
  'pet-identified': 'overview.check_mark_label_pet_identified',
  reviewed: 'overview.check_mark_label_reviewed',
} as const;

interface EventCheckMarkProps {
  state: Exclude<EventCheckState, 'none'>;
}

const EventCheckMark: React.FC<EventCheckMarkProps> = ({ state }) => {
  const { t } = useTranslation();
  const label = t(LABEL_KEY[state]);

  return (
    <span
      className={`timeline-title-badge timeline-title-badge-${state}`}
      title={label}
      aria-label={label}
    >
      <BadgeCheck aria-hidden />
    </span>
  );
};

export default EventCheckMark;
