import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import * as React from 'react';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { DeviceSettingsForm } from '../DeviceSettingsForm.tsx';
import { renderWithProviders } from '@/test/render.tsx';

const client = new QueryClient();

afterEach(() => {
  cleanup();
  client.clear();
});

/** A form whose only edit is in a part kept beside the device's settings. */
const FormWithEditedPart: React.FC = () => {
  const [value, setValue] = React.useState('edited');
  return (
    <DeviceSettingsForm
      deviceId={7}
      settings={[]}
      parts={[
        {
          key: 'part',
          section: <p>{value}</p>,
          isDirty: value === 'edited',
          isSaving: false,
          error: null,
          save: async () => undefined,
          reset: () => setValue('saved'),
        },
      ]}
    />
  );
};

async function cancelEditedPart() {
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <FormWithEditedPart />
    </QueryClientProvider>,
  );
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
}

describe('DeviceSettingsForm', () => {
  it('asks before Cancel discards a part’s edits', async () => {
    await cancelEditedPart();

    assert.ok(screen.getByRole('dialog'));
    assert.ok(screen.getByText('edited'));
  });

  it('discards a part’s edits once confirmed', async () => {
    await cancelEditedPart();

    await userEvent.click(screen.getByRole('button', { name: /^Discard/ }));

    assert.ok(screen.getByText('saved'));
  });
});
