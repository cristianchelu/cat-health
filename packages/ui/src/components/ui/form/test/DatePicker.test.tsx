import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen } from '@testing-library/react';

import { DatePicker } from '../DatePicker.tsx';
import { renderWithProviders } from '@/test/render.tsx';

afterEach(() => {
  cleanup();
});

describe('DatePicker', () => {
  it('shows a stored calendar date unshifted', async () => {
    // A bare `new Date('2021-03-25')` is UTC midnight, the day before west of UTC.
    await renderWithProviders(
      <DatePicker aria-label="Birth date" value="2021-03-25" readOnly />,
    );

    const input = screen.getByLabelText<HTMLInputElement>('Birth date');
    assert.equal(input.value, '2021-03-25');
  });

  it('renders an empty string for a missing or unparseable value', async () => {
    await renderWithProviders(
      <>
        <DatePicker aria-label="Empty" value="" readOnly />
        <DatePicker aria-label="Junk" value="not-a-date" readOnly />
      </>,
    );

    assert.equal(screen.getByLabelText<HTMLInputElement>('Empty').value, '');
    assert.equal(screen.getByLabelText<HTMLInputElement>('Junk').value, '');
  });
});
