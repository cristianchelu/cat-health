import * as React from 'react';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { Switch } from '../Switch.tsx';
import { renderWithProviders } from '@/test/render.tsx';

afterEach(() => {
  cleanup();
});

function Harness() {
  const [checked, setChecked] = React.useState(false);
  return (
    <Switch
      checked={checked}
      onCheckedChange={setChecked}
      aria-label="Import Kitchen fountain"
    />
  );
}

describe('Switch', () => {
  it('is announced as a switch, by its name, and toggles', async () => {
    await renderWithProviders(<Harness />);

    const toggle = screen.getByRole<HTMLInputElement>('switch', {
      name: 'Import Kitchen fountain',
    });
    await userEvent.click(toggle);

    assert.equal(toggle.checked, true);
  });
});
