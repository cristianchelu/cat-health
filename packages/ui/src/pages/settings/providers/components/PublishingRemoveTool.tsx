import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { apiErrorMessage } from '@/api/apiClient';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useClearAccountPublishing } from '@/hooks/queries/deviceQueries';

interface PublishingRemoveToolProps {
  accountId: number;
  /** Where the account publishes, as its brand names it. */
  destination: string;
  /** Receives the failure to show, or `undefined` when a new attempt starts. */
  onError: (message: string | undefined) => void;
}

/**
 * Withdraws everything a switched-off account announced at its destination,
 * behind a confirm: what was arranged there does not come back.
 */
const PublishingRemoveTool: React.FC<PublishingRemoveToolProps> = ({
  accountId,
  destination,
  onError,
}) => {
  const { t } = useTranslation();
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const clear = useClearAccountPublishing(accountId);

  const remove = async () => {
    onError(undefined);
    try {
      await clear.mutateAsync();
    } catch (err) {
      console.error(err);
      onError(
        apiErrorMessage(
          err,
          t('settings.publishing_remove_error', { destination }),
        ),
      );
    } finally {
      setConfirmOpen(false);
    }
  };

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={() => setConfirmOpen(true)}
      >
        {t('settings.publishing_remove_button', { destination })}
      </Button>
      <ConfirmDialog
        open={confirmOpen}
        variant="danger"
        title={t('settings.publishing_remove_confirm_title', { destination })}
        description={t('settings.publishing_remove_confirm_description', {
          destination,
        })}
        confirmLabel={t('settings.publishing_remove_confirm_button')}
        isConfirming={clear.isPending}
        onConfirm={() => void remove()}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  );
};

export { PublishingRemoveTool, type PublishingRemoveToolProps };
