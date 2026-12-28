import * as React from 'react';
import { Funnel } from 'lucide-react';
import { useIsPhone } from '@/hooks/useIsPhone';
import { Button } from './Button';
import { PickerSheet } from './PickerSheet';
import { Popover, PopoverContent, PopoverTrigger } from './Popover';
import './FilterMenu.css';

interface FilterMenuProps {
  /** Names the control, and titles the drawer on a phone. */
  label: string;
  /** Something is being held back, so the button says so. */
  isActive: boolean;
  /** The filter's own fields. They apply as they change. */
  children: React.ReactNode;
}

/**
 * What a list is narrowed by, behind one icon in its header: a drawer on a
 * phone, a panel under the icon elsewhere, so the list stays in view.
 */
const FilterMenu: React.FC<FilterMenuProps> = ({
  label,
  isActive,
  children,
}) => {
  const isPhone = useIsPhone();
  const [isOpen, setIsOpen] = React.useState(false);

  const button = (
    <Button
      variant={isActive ? 'outline' : 'ghost'}
      size="sm"
      icon
      title={label}
      aria-label={label}
      aria-pressed={isActive}
      onClick={isPhone ? () => setIsOpen(true) : undefined}
    >
      <Funnel size={16} aria-hidden />
    </Button>
  );

  if (isPhone) {
    return (
      <>
        {button}
        <PickerSheet open={isOpen} onOpenChange={setIsOpen} title={label}>
          {children}
        </PickerSheet>
      </>
    );
  }

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>{button}</PopoverTrigger>
      <PopoverContent className="filter-menu" align="end" aria-label={label}>
        {children}
      </PopoverContent>
    </Popover>
  );
};

export { FilterMenu, type FilterMenuProps };
