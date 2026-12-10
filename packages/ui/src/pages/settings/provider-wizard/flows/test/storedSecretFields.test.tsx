import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import * as React from 'react';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useForm } from 'react-hook-form';
import type { SecretConfigKey } from 'shared';

import { renderWithProviders } from '@/test/render.tsx';
import type {
  ProviderAccountFieldsProps,
  ProviderAccountFormValues,
} from '../accountConfigTypes.ts';
import { MqttAccountFields } from '../mqtt/MqttAccountFields.tsx';
import { mqttToConfig, mqttToFormValues } from '../mqtt/mqttAccountConfig.ts';
import { SurePetAccountFields } from '../surepet/SurePetAccountFields.tsx';

const REMOVE = 'settings.stored_secret_remove_action';
const KEEP = 'settings.stored_secret_placeholder';

interface EditFormProps {
  Fields: React.FC<ProviderAccountFieldsProps>;
  config: Record<string, unknown>;
  storedSecrets: SecretConfigKey[];
  onSave?: (values: ProviderAccountFormValues) => void;
}

/** An account edit form as the provider page hosts it, with its Save. */
function EditForm({ Fields, config, storedSecrets, onSave }: EditFormProps) {
  const form = useForm<ProviderAccountFormValues>({
    defaultValues: { name: 'Account', enabled: true, config },
  });
  return (
    <form onSubmit={form.handleSubmit((values) => onSave?.(values))}>
      <Fields
        control={form.control}
        resetField={form.resetField}
        mode="edit"
        storedSecrets={storedSecrets}
        onConnectProvider={() => {}}
        onBlockedChange={() => {}}
      />
      <button type="submit">Save</button>
    </form>
  );
}

const brokerConfig = mqttToFormValues({ url: 'mqtt://broker.lan:1883' });

afterEach(() => {
  cleanup();
});

describe('stored secrets on an account edit form', () => {
  it('offers to remove a stored broker password', async () => {
    await renderWithProviders(
      <EditForm
        Fields={MqttAccountFields}
        config={brokerConfig}
        storedSecrets={['password']}
      />,
    );

    assert.equal(screen.queryAllByRole('button', { name: REMOVE }).length, 1);
  });

  it('does not offer to remove a password nothing stored', async () => {
    await renderWithProviders(
      <EditForm
        Fields={MqttAccountFields}
        config={brokerConfig}
        storedSecrets={[]}
      />,
    );

    assert.equal(screen.queryAllByRole('button', { name: REMOVE }).length, 0);
  });

  it('does not offer to remove the SurePet password the account needs', async () => {
    await renderWithProviders(
      <EditForm
        Fields={SurePetAccountFields}
        config={{ email: 'me@example.com', password: '' }}
        storedSecrets={['password']}
      />,
    );

    assert.equal(screen.queryAllByRole('button', { name: REMOVE }).length, 0);
  });

  it('stops saying a blank field keeps the password once it is removed', async () => {
    const user = userEvent.setup();
    await renderWithProviders(
      <EditForm
        Fields={MqttAccountFields}
        config={brokerConfig}
        storedSecrets={['password']}
      />,
    );

    await user.click(screen.getByRole('button', { name: REMOVE }));

    assert.equal(screen.queryAllByPlaceholderText(KEEP).length, 0);
  });

  it('saves a removed password as null', async () => {
    const user = userEvent.setup();
    const saved: ProviderAccountFormValues[] = [];
    await renderWithProviders(
      <EditForm
        Fields={MqttAccountFields}
        config={brokerConfig}
        storedSecrets={['password']}
        onSave={(values) => saved.push(values)}
      />,
    );

    await user.click(screen.getByRole('button', { name: REMOVE }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    assert.equal(saved.length, 1);
    assert.equal(mqttToConfig(saved[0].config).password, null);
  });
});
