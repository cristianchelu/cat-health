import * as React from 'react';
import { AdaptiveSelect } from '@/components/ui/AdaptiveSelect';
import type { PickerOption } from '@/components/ui/pickerOptions';
import type { EventFact } from './buildEventFacts';
import { Fact } from './EventFacts';
import './EventCatSelect.css';

interface EventCatSelectProps {
  fact: EventFact;
  options: PickerOption[];
  value: string;
  disabled: boolean;
  onPick: (value: string) => void;
  /** Phone only: opens the options as a page of the host sheet. */
  onOpenPage: () => void;
}

/** The cat's cell in the facts grid while it is still open to correction. */
const EventCatSelect: React.FC<EventCatSelectProps> = ({
  fact,
  options,
  value,
  disabled,
  onPick,
  onOpenPage,
}) => (
  <div className="event-cat-select">
    <AdaptiveSelect
      className="event-cat-select-control"
      label={fact.label}
      options={options}
      value={value}
      disabled={disabled}
      onValueChange={onPick}
      onOpenPage={onOpenPage}
    >
      <span className="event-cat-select-face">
        <Fact fact={fact} />
      </span>
    </AdaptiveSelect>
  </div>
);

export default EventCatSelect;
