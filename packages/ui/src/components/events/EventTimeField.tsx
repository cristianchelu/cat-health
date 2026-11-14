import * as React from 'react';
import type { TimestampPrecision } from 'shared';

import { Checkbox, DatePicker, FormField, Input } from '@/components/ui/form';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import type { EventTimeDraft } from './eventTimeModel';
import './EventTimeField.css';

interface EventTimeFieldLabels {
  field: string;
  date: string;
  time: string;
  timeUnknown: string;
  /** Names the choice of how exact the time is. */
  knownTo: string;
  day: string;
  month: string;
  year: string;
  unknown: string;
}

/** How exact the time is, as the choice offers it; `day` covers an exact time too. */
type KnownTo = TimestampPrecision;

interface EventTimeFieldProps {
  value: EventTimeDraft;
  onChange: (value: EventTimeDraft) => void;
  /** The rough times the event's type may take, from `EVENT_TIMESTAMP_PRECISIONS`. */
  allowed: readonly TimestampPrecision[];
  labels: EventTimeFieldLabels;
  error?: string;
  disabled?: boolean;
}

/**
 * When an event happened: a date and a time of day, or the date alone when
 * the type allows a day and the time is not known.
 */
const EventTimeField: React.FC<EventTimeFieldProps> = ({
  value,
  onChange,
  allowed,
  labels,
  error,
  disabled,
}) => {
  const knownTo: KnownTo = value.precision ?? 'day';
  const choices = (['day', 'month', 'year', 'unknown'] as const).filter(
    (precision) => precision === 'day' || allowed.includes(precision),
  );
  const options = choices.map((precision) => ({
    value: precision,
    label: labels[precision],
  }));

  return (
    <FormField label={labels.field} error={error}>
      <div className="event-time-field">
        {options.length > 1 && (
          <SegmentedControl
            aria-label={labels.knownTo}
            options={options}
            value={knownTo}
            onValueChange={(next) =>
              onChange({
                ...value,
                precision: next === 'day' ? null : next,
                time: '',
              })
            }
            disabled={disabled}
          />
        )}
        <EventTimeInputs
          value={value}
          onChange={onChange}
          allowed={allowed}
          labels={labels}
          disabled={disabled}
        />
      </div>
    </FormField>
  );
};

/** The inputs for the precision chosen. */
const EventTimeInputs: React.FC<Omit<EventTimeFieldProps, 'error'>> = ({
  value,
  onChange,
  allowed,
  labels,
  disabled,
}) => {
  if (value.precision === 'unknown') return null;

  if (value.precision === 'month') {
    return (
      <Input
        type="month"
        aria-label={labels.month}
        value={value.date.slice(0, 7)}
        onChange={(event) =>
          onChange({ ...value, date: `${event.target.value}-01` })
        }
        disabled={disabled}
      />
    );
  }

  if (value.precision === 'year') {
    return (
      <Input
        type="number"
        inputMode="numeric"
        aria-label={labels.year}
        value={value.date.slice(0, 4)}
        onChange={(event) =>
          onChange({ ...value, date: `${event.target.value}-01-01` })
        }
        disabled={disabled}
      />
    );
  }

  const timeUnknown = value.precision === 'day';
  return (
    <>
      <div className="event-time-field-inputs">
        <DatePicker
          aria-label={labels.date}
          value={value.date}
          onChange={(event) => onChange({ ...value, date: event.target.value })}
          disabled={disabled}
        />
        {!timeUnknown && (
          <Input
            type="time"
            aria-label={labels.time}
            value={value.time}
            onChange={(event) =>
              onChange({ ...value, time: event.target.value })
            }
            disabled={disabled}
          />
        )}
      </div>
      {allowed.includes('day') && (
        <Checkbox
          label={labels.timeUnknown}
          checked={timeUnknown}
          onCheckedChange={(checked) =>
            onChange({ ...value, precision: checked ? 'day' : null, time: '' })
          }
          disabled={disabled}
        />
      )}
    </>
  );
};

EventTimeField.displayName = 'EventTimeField';

export { EventTimeField, type EventTimeFieldLabels, type EventTimeFieldProps };
