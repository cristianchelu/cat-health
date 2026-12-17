import * as React from 'react';
import { ListChecks } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import './EventAnnotated.css';

const EventAnnotated: React.FC = () => {
  const { t } = useTranslation();
  const label = t('overview.annotated');

  return (
    <span
      className="event-annotated timeline-title-badge"
      title={label}
      aria-label={label}
    >
      <ListChecks aria-hidden />
    </span>
  );
};

export default EventAnnotated;
