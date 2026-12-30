import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { LoadError } from '@/components/ui/LoadError';
import { useProviders } from '@/hooks/queries/deviceQueries';
import {
  getProviderBrand,
  providerBrandLabel,
} from '../flows/providerBrandRegistry.ts';
import { hasAccountConfigModule } from '../flows/accountConfigRegistry.ts';
import {
  ProviderPickerList,
  type PickerGroup,
} from '../components/ProviderPickerList';
import {
  groupProvidersByCategory,
  PROVIDER_CATEGORY_LABEL_KEYS,
} from '../providerCategories.ts';

interface PickProviderStepProps {
  value: string | null;
  onChange: (provider: string) => void;
  onContinue: () => void;
}

/**
 * Choose which provider to connect.
 *
 * No stepper is rendered here or by the caller: how many steps the flow has
 * depends on the chosen provider's capabilities, so the count is unknowable
 * until this step is done.
 */
export const PickProviderStep: React.FC<PickProviderStepProps> = ({
  value,
  onChange,
  onContinue,
}) => {
  const { t } = useTranslation();
  const { data: providers = [], isLoadingError } = useProviders();
  const headingId = React.useId();

  // Internal providers are not user-addable, and a provider with no connect
  // form has nothing to ask for — there is no raw-JSON path any more.
  const pickable = providers.filter(
    (p) => !p.internal && hasAccountConfigModule(p.name),
  );
  const groups: PickerGroup[] = groupProvidersByCategory(pickable).map(
    (group) => ({
      label: t(PROVIDER_CATEGORY_LABEL_KEYS[group.category]),
      options: group.providers.map((p) => ({
        value: p.name,
        title: providerBrandLabel(getProviderBrand(p.name), t),
        provider: p.name,
      })),
    }),
  );

  return (
    <div className="connect-provider-step">
      <h2 id={headingId}>{t('settings.pick_provider_title')}</h2>
      <p className="connect-provider-subtitle">
        {t('settings.pick_provider_subtitle')}
      </p>

      {/* The heading is the prompt; a legend would repeat it to a screen reader. */}
      {isLoadingError ? (
        <LoadError />
      ) : (
        <ProviderPickerList
          labelledBy={headingId}
          groups={groups}
          value={value}
          onChange={onChange}
        />
      )}

      {/* Back/exit lives in the wizard header; a Cancel here would duplicate it. */}
      <div className="connect-provider-actions">
        <Button type="button" onClick={onContinue} disabled={!value}>
          {t('settings.continue')}
        </Button>
      </div>
    </div>
  );
};
