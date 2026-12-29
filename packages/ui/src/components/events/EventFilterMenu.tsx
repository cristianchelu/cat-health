import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  Brush,
  CircleAlert,
  Drumstick,
  Funnel,
  GlassWater,
  List,
  Toilet,
  Trash2,
  UtensilsCrossed,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { PickerList } from '@/components/ui/PickerList';
import { PickerSheet } from '@/components/ui/PickerSheet';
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

interface FilterSwitchProps {
  icon: LucideIcon;
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

const FilterSwitch: React.FC<FilterSwitchProps> = ({
  icon: Icon,
  label,
  checked,
  onCheckedChange,
}) => {
  const id = React.useId();
  return (
    <div className="event-filter-menu-switch">
      <Icon size={18} aria-hidden />
      <label htmlFor={id}>{label}</label>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
};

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
  const [isOpen, setIsOpen] = React.useState(false);
  const isActive = isFilteringEvents(value);
  const menuLabel = t('event_filter.menu_label');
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
    <>
      <Button
        variant={isActive ? 'outline' : 'ghost'}
        size="sm"
        icon
        title={menuLabel}
        aria-label={menuLabel}
        aria-pressed={isActive}
        onClick={() => setIsOpen(true)}
      >
        <Funnel size={16} aria-hidden />
      </Button>
      <PickerSheet open={isOpen} onOpenChange={setIsOpen} title={menuLabel}>
        <div className="event-filter-menu">
          <FilterSwitch
            icon={CircleAlert}
            label={t('event_filter.attention_label')}
            checked={value.needsAttention}
            onCheckedChange={(needsAttention) =>
              onChange({ ...value, needsAttention })
            }
          />
          <FilterSwitch
            icon={Trash2}
            label={t('event_filter.deleted_label')}
            checked={value.deleted}
            onCheckedChange={(deleted) => onChange({ ...value, deleted })}
          />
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
      </PickerSheet>
    </>
  );
};

export default EventFilterMenu;
