import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { PetKitProvider } from '../PetKitProvider.ts';

describe('PetKitProvider', () => {
  const provider = new PetKitProvider();

  it('exposes discovery and pet linking capabilities', () => {
    assert.equal(provider.name, 'petkit');
    assert.equal(provider.capabilities.supports_discovery, true);
    assert.equal(provider.capabilities.supports_pet_linking, true);
    assert.deepEqual(provider.capabilities.supported_device_types, [
      'litterbox',
      'feeder',
    ]);
  });

  it('validates account config with username and password', () => {
    assert.equal(
      provider.validateAccountConfig({
        username: 'cat@example.com',
        password: 'secret',
      }),
      true,
    );
    assert.equal(provider.validateAccountConfig({ username: 'x' }), false);
  });

  it('refuses an email change while devices are registered', () => {
    const previous = { username: 'old@example.com', password: 'secret' };
    const next = { username: 'new@example.com', password: 'secret' };
    assert.equal(
      typeof provider.validateAccountConfigChange({
        previousConfig: previous,
        nextConfig: next,
        registeredDeviceCount: 2,
      }),
      'string',
    );
    assert.equal(
      provider.validateAccountConfigChange({
        previousConfig: previous,
        nextConfig: { ...previous, password: 'other' },
        registeredDeviceCount: 2,
      }),
      null,
    );
    assert.equal(
      provider.validateAccountConfigChange({
        previousConfig: previous,
        nextConfig: next,
        registeredDeviceCount: 0,
      }),
      null,
    );
  });
});

describe('PetKitProvider.reconcileRuntimeState', () => {
  const provider = new PetKitProvider();
  const RUNTIME = {
    session_id: 'sid',
    session_user_id: 'uid',
    session_expires_in: 3600,
    session_created_at: '2026-01-01T00:00:00.000Z',
    region: 'de',
    api_base_url: 'https://api.eu-pet.com/latest/',
    sync: { litter_cursors: { '501': 1_750_000_000 } },
  };

  function reconcile(
    previousConfig: unknown,
    nextConfig: unknown,
    runtimeState: unknown = RUNTIME,
  ) {
    return provider.reconcileRuntimeState({
      previousConfig,
      nextConfig,
      runtimeState,
    });
  }

  it('keeps everything when credentials are unchanged', () => {
    const result = reconcile(
      { username: 'you@example.com', password: 'pw' },
      { username: 'you@example.com', password: 'pw', pet_links: [] },
    );

    assert.deepEqual(result, RUNTIME);
  });

  it('drops the session but keeps the cursor on a password rotation', () => {
    const result = reconcile(
      { username: 'you@example.com', password: 'old' },
      { username: 'you@example.com', password: 'new' },
    );

    assert.equal(result.session_id, undefined);
    assert.equal(result.api_base_url, undefined);
    assert.deepEqual(
      result.sync,
      RUNTIME.sync,
      'same account, so ingest cursors are still valid',
    );
  });

  it('drops the cursor too when the username changes', () => {
    const result = reconcile(
      { username: 'old@example.com', password: 'pw' },
      { username: 'new@example.com', password: 'pw' },
    );

    assert.equal(result.session_id, undefined);
    assert.equal(
      result.sync,
      undefined,
      'a different account has a different record history',
    );
  });

  it('does not mutate the runtime state it is given', () => {
    const runtime = { ...RUNTIME };
    reconcile(
      { username: 'a@example.com', password: 'pw' },
      { username: 'b@example.com', password: 'pw' },
      runtime,
    );

    assert.deepEqual(runtime, RUNTIME);
  });
});
