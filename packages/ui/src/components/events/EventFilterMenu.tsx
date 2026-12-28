import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  Brush,
  Drumstick,
  GlassWater,
  List,
  Toilet,
  UtensilsCrossed,
  type LucideIcon,
} from 'lucide-react';
import { FilterMenu } from '@/components/ui/FilterMenu';
import { PickerList } from '@/components/ui/PickerList';
import type { PickerOption } from '@/components/ui/pickerOptions';
import { Switch } from '@/components/ui/Switch';
import {
  isFilteringEvents,
  type EventFilter,
  type FilterableEventType,
} from './eventFilter';
import './EventFilterMenu.css';

const TYPE_ICONS: Record<FilterableEventType, LucideIcon> = {
  litterbox_use: Toilet,
  litterbox_maintenance: Brush,
  water_intake: GlassWater,
  food_intake: Drumstick,
  food_served: UtensilsCrossed,
};

const ALL_TYPES = 'all';

interface EventFilterMenuProps {
  /** The kinds this list holds. One kind leaves nothing to choose between. */
  types: { type: FilterableEventType; label: string }[];
  value: EventFilter;
  onChange: (value: EventFilter) => void;
}

/** What an event list can be narrowed by. */
const EventFilterMenu: React.FC<EventFilterMenuProps> = ({
  types,
  value,
  onChange,
}) => {
  const { t } = useTranslation();
  const attentionId = React.useId();
  const typeLabel = t('event_filter.type_label');
  const typeOptions: PickerOption[] = [
    {
      value: ALL_TYPES,
      label: t('event_filter.type_option_all'),
      leading: <List size={18} aria-hidden />,
      group: typeLabel,
    },
    ...types.map(({ type, label }) => {
      const Icon = TYPE_ICONS[type];
      return {
        value: type,
        label,
        leading: <Icon size={18} aria-hidden />,
        group: typeLabel,
      };
    }),
  ];
  return (
    <FilterMenu
      label={t('event_filter.menu_label')}
      isActive={isFilteringEvents(value)}
    >
      <div className="event-filter-menu">
        <div className="event-filter-menu-attention">
          <label htmlFor={attentionId}>
            {t('event_filter.attention_label')}
          </label>
          <Switch
            id={attentionId}
            checked={value.needsAttention}
            onCheckedChange={(needsAttention) =>
              onChange({ ...value, needsAttention })
            }
          />
        </div>
        {types.length > 1 && (
          <PickerList
            role="radiogroup"
            aria-label={typeLabel}
            optionRole="radio"
            value={value.eventType ?? ALL_TYPES}
            options={typeOptions}
            onSelect={(next) =>
              onChange({
                ...value,
                eventType:
                  types.find(({ type }) => type === next)?.type ?? null,
              })
            }
          />
        )}
      </div>
    </FilterMenu>
  );
};

export default EventFilterMenu;
