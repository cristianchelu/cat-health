import * as React from 'react';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { SegmentedControl } from '../SegmentedControl.tsx';
import { renderWithProviders } from '@/test/render.tsx';

afterEach(() => {
  cleanup();
});

const OPTIONS = [
  { value: 'day', label: 'Day' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
] as const;

type Option = (typeof OPTIONS)[number]['value'];

/** Controlled, as a form holds it. */
function Harness() {
  const [value, setValue] = React.useState<Option>('day');
  return (
    <SegmentedControl
      aria-label="Known to the"
      options={OPTIONS}
      value={value}
      onValueChange={setValue}
    />
  );
}

describe('SegmentedControl', () => {
  it('is one radio group with the chosen option checked', async () => {
    await renderWithProviders(<Harness />);
    assert.ok(screen.getByRole('radiogroup', { name: 'Known to the' }));
    assert.equal(
      screen.getByRole('radio', { name: 'Day' }).getAttribute('aria-checked'),
      'true',
    );
  });

  it('chooses on click', async () => {
    const user = userEvent.setup();
    await renderWithProviders(<Harness />);
    await user.click(screen.getByRole('radio', { name: 'Year' }));
    assert.equal(
      screen.getByRole('radio', { name: 'Year' }).getAttribute('aria-checked'),
      'true',
    );
  });

  it('moves the choice with the arrow keys, wrapping at the ends', async () => {
    const user = userEvent.setup();
    await renderWithProviders(<Harness />);
    await user.tab();
    await user.keyboard('{ArrowLeft}');
    const year = screen.getByRole('radio', { name: 'Year' });
    assert.equal(year.getAttribute('aria-checked'), 'true');
    assert.equal(document.activeElement, year);
  });

  it('makes only the chosen option a tab stop', async () => {
    await renderWithProviders(<Harness />);
    const tabStops = screen
      .getAllByRole('radio')
      .map((radio) => radio.getAttribute('tabindex'));
    assert.deepEqual(tabStops, ['0', '-1', '-1']);
  });
});
