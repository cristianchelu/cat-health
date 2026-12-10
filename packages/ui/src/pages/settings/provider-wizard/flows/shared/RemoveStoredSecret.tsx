import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import './RemoveStoredSecret.css';

interface RemoveStoredSecretProps {
  onRemove: () => void;
}

/** The tool under a secret field that marks its stored value for removal on save. */
export const RemoveStoredSecret: React.FC<RemoveStoredSecretProps> = ({
  onRemove,
}) => {
  const { t } = useTranslation();
  return (
    <div className="remove-stored-secret">
      <Button type="button" variant="ghost" size="sm" onClick={onRemove}>
        {t('settings.stored_secret_remove_action')}
      </Button>
    </div>
  );
};
