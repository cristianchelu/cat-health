import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { EmptyState } from './PageState';

interface LoadErrorProps {
  /** The server answered that the record does not exist. */
  isGone?: boolean;
}

/** Stands where a record or a list would be when it could not be read. */
const LoadError: React.FC<LoadErrorProps> = ({ isGone = false }) => {
  const { t } = useTranslation();
  return (
    <EmptyState
      message={isGone ? t('common.not_found') : t('common.could_not_load')}
    />
  );
};

export { LoadError, type LoadErrorProps };
