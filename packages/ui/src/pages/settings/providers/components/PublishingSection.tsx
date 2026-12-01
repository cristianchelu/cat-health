import * as React from 'react';
import { useController, type Control } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Droplet, ImageIcon, MapPin, Scale, Utensils } from 'lucide-react';
import type { PetFactGroup } from 'shared';
import { getDeviceIcon } from '@/components/icons/deviceIcons';
import { LitterboxIcon } from '@/components/icons/LitterboxIcon';
import { Callout } from '@/components/ui/Callout';
import { useAccountPublishing } from '@/hooks/queries/deviceQueries';
import type { TranslationKey } from '@/lib/translationKey';
import type { ProviderAccountFormValues } from '../../provider-wizard/flows/accountConfigTypes.ts';
import {
  publishingRows,
  readPublishingDraft,
  setDevicePublished,
  setPetGroupPublished,
} from '../publishingSelection.ts';
import {
  PublishingSelectionView,
  type PublishingTileAccent,
} from './PublishingSelectionView';

interface GroupPresentation {
  glyph: React.ReactNode;
  accent: PublishingTileAccent;
  nameKey: TranslationKey;
  /** The line an unavailable group shows in place of a value to publish. */
  missingKey?: TranslationKey;
}

const GLYPH_SIZE = '1em';

const GROUPS: Record<PetFactGroup, GroupPresentation> = {
  presence: {
    glyph: <MapPin size={GLYPH_SIZE} />,
    accent: 'presence',
    nameKey: 'settings.publishing_group_label_presence',
  },
  weight: {
    glyph: <Scale size={GLYPH_SIZE} />,
    accent: 'weight',
    nameKey: 'settings.publishing_group_label_weight',
    missingKey: 'settings.publishing_group_missing_weight',
  },
  litterbox: {
    glyph: <LitterboxIcon size={GLYPH_SIZE} />,
    accent: 'litterbox',
    nameKey: 'settings.publishing_group_label_litterbox',
    missingKey: 'settings.publishing_group_missing_litterbox',
  },
  water: {
    glyph: <Droplet size={GLYPH_SIZE} />,
    accent: 'water',
    nameKey: 'settings.publishing_group_label_water',
    missingKey: 'settings.publishing_group_missing_water',
  },
  food: {
    glyph: <Utensils size={GLYPH_SIZE} />,
    accent: 'food',
    nameKey: 'settings.publishing_group_label_food',
    missingKey: 'settings.publishing_group_missing_food',
  },
  photo: {
    glyph: <ImageIcon size={GLYPH_SIZE} />,
    accent: 'neutral',
    nameKey: 'settings.publishing_group_label_photo',
    missingKey: 'settings.publishing_group_missing_photo',
  },
};

interface PublishingSectionProps {
  accountId: number;
  control: Control<ProviderAccountFormValues>;
}

/**
 * What a publishing account sends, edited as part of the account form: the
 * draft lives under `config.publishing`, which the provider's config module
 * carries through, so the page's one Save persists it.
 */
const PublishingSection: React.FC<PublishingSectionProps> = ({
  accountId,
  control,
}) => {
  const { t, i18n } = useTranslation();
  const { data: catalog, isError } = useAccountPublishing(accountId);
  const { field } = useController({ control, name: 'config.publishing' });

  if (isError) {
    return (
      <Callout tone="error" message={t('settings.publishing_load_error')} />
    );
  }
  if (!catalog) return null;

  const draft = readPublishingDraft(field.value);
  const rows = publishingRows(catalog, draft);
  if (rows.pets.length === 0 && rows.devices.length === 0) return null;

  return (
    <PublishingSelectionView
      pets={rows.pets.map((pet) => ({
        id: pet.petId,
        name: pet.name,
        avatarUrl: pet.avatarUrl,
        tiles: pet.groups.map((row) => {
          const group = GROUPS[row.group];
          const name = t(group.nameKey);
          return {
            id: row.group,
            glyph: group.glyph,
            accent: group.accent,
            name,
            note:
              row.available || !group.missingKey
                ? undefined
                : t(group.missingKey),
            published: row.published,
            available: row.available,
            switchLabel: t('settings.publishing_pet_group_aria', {
              pet: pet.name,
              group: name.toLocaleLowerCase(i18n.language),
            }),
            onPublishedChange: (published: boolean) =>
              field.onChange(
                setPetGroupPublished(
                  catalog,
                  draft,
                  pet.petId,
                  row.group,
                  published,
                ),
              ),
          };
        }),
      }))}
      devicesTitle={t('settings.devices')}
      devices={rows.devices.map((device) => ({
        id: String(device.deviceId),
        glyph: getDeviceIcon(device.type),
        accent: 'neutral',
        name: device.name,
        note: t(`device_types.${device.type}`),
        published: device.published,
        available: true,
        switchLabel: t('settings.publishing_device_aria', {
          name: device.name,
        }),
        onPublishedChange: (published: boolean) =>
          field.onChange(setDevicePublished(draft, device.deviceId, published)),
      }))}
    />
  );
};

export { PublishingSection, type PublishingSectionProps };
