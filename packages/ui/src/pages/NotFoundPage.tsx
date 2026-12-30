import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { AppHeader, AppHeaderBar } from '@/components/ui/AppHeader';

/** What an address the app has no page for shows. */
const NotFoundPage: React.FC = () => {
  const { t } = useTranslation();
  return (
    <div className="page-shell-narrow">
      <AppHeader>
        <AppHeaderBar
          back={{ to: '/', label: t('navigation.overview') }}
          title={t('common.not_found')}
        />
      </AppHeader>
    </div>
  );
};

export default NotFoundPage;
