import * as React from 'react';
import { cn } from '@/lib/utils';
import { Button } from './Button';
import { ControlGroup } from './ControlGroup';
import './SegmentedControl.css';

interface SegmentedOption<K extends string> {
  value: K;
  label: string;
  /** Drawn before the label. */
  icon?: React.ReactNode;
}

interface SegmentedControlProps<K extends string> {
  options: ReadonlyArray<SegmentedOption<K>>;
  value: K;
  onValueChange: (value: K) => void;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  disabled?: boolean;
  className?: string;
}

const KEY_STEP = new Map([
  ['ArrowRight', 1],
  ['ArrowDown', 1],
  ['ArrowLeft', -1],
  ['ArrowUp', -1],
]);

/**
 * One choice out of a few, side by side: a radio group drawn as fused
 * buttons. The chosen one is the only tab stop and the arrow keys move the
 * choice, as a native radio group does.
 */
function SegmentedControl<K extends string>({
  options,
  value,
  onValueChange,
  disabled,
  className,
  ...labelling
}: SegmentedControlProps<K>) {
  const buttons = React.useRef<(HTMLButtonElement | null)[]>([]);

  const handleKeyDown = (event: React.KeyboardEvent, index: number) => {
    const step = KEY_STEP.get(event.key);
    if (step === undefined) return;
    event.preventDefault();
    const next = (index + step + options.length) % options.length;
    onValueChange(options[next].value);
    buttons.current[next]?.focus();
  };

  return (
    <ControlGroup
      role="radiogroup"
      className={cn('segmented-control', className)}
      {...labelling}
    >
      {options.map((option, index) => {
        const checked = option.value === value;
        return (
          <Button
            key={option.value}
            ref={(element) => {
              buttons.current[index] = element;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            variant={checked ? 'outline' : 'neutral'}
            size="sm"
            disabled={disabled}
            onClick={() => onValueChange(option.value)}
            onKeyDown={(event) => handleKeyDown(event, index)}
          >
            {option.icon}
            <span>{option.label}</span>
          </Button>
        );
      })}
    </ControlGroup>
  );
}

export { SegmentedControl, type SegmentedControlProps, type SegmentedOption };
