import { useTranslation } from 'react-i18next';
import { Cat, CircleHelp } from 'lucide-react';
import { NON_PET_CAUSES, type GetEventListItemDTO } from 'shared';
import Avatar from '@/components/ui/Avatar';
import type { PickerOption } from '@/components/ui/pickerOptions';
import { usePets } from '@/hooks/queries/petQueries';
import { causeLabelKey } from '@/lib/eventAttribution';
import { offerablePets } from '@/lib/pets';
import { CAUSE_ICONS } from './causeIcons';
import { BROWSE_REUSE_MS } from './useEventDetail';

/**
 * Everything an event can be put down to: the cats, not sure, then not a cat.
 * The non-pet causes settle an event as finally as a cat does, so they share
 * the list under a heading of their own.
 */
export function useAttributionOptions(
  event: Pick<GetEventListItemDTO, 'pet_id'>,
): PickerOption[] {
  const { t } = useTranslation();
  const { data: pets } = usePets({ staleTime: BROWSE_REUSE_MS });
  return [
    ...offerablePets(pets ?? [], [event.pet_id]).map((pet) => ({
      value: `pet:${pet.id}`,
      label: pet.name,
      leading: (
        <Avatar
          size="sm"
          src={pet.avatar_url}
          alt=""
          fallbackIcon={<Cat size={16} aria-hidden />}
        />
      ),
    })),
    {
      value: 'unknown',
      label: t('event_details.edit_not_sure'),
      subline: t('event_details.edit_not_sure_hint'),
      // An `Avatar` keeps the label in line with the faces above it.
      leading: (
        <Avatar
          size="sm"
          alt=""
          fallbackIcon={<CircleHelp size={16} aria-hidden />}
        />
      ),
    },
    ...NON_PET_CAUSES.map((cause) => {
      const Icon = CAUSE_ICONS[cause];
      return {
        value: cause,
        label: t(causeLabelKey(cause)),
        leading: <Icon size={16} aria-hidden />,
        group: t('event_details.edit_not_a_cat'),
      };
    }),
  ];
}
