import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { PetKitProvider } from '../PetKitProvider.ts';

describe('PetKitProvider', () => {
  const provider = new PetKitProvider();

  it('accepts an account config with username and password', () => {
    assert.equal(
      provider.validateAccountConfig({
        username: 'cat@example.com',
        password: 'secret',
      }),
      true,
    );
  });

  it('rejects an account config without a password', () => {
    assert.equal(provider.validateAccountConfig({ username: 'x' }), false);
  });

  const previous = { username: 'old@example.com', password: 'secret' };

  it('refuses an email change while devices are registered', () => {
    assert.equal(
      typeof provider.validateAccountConfigChange({
        previousConfig: previous,
        nextConfig: { ...previous, username: 'new@example.com' },
        registeredDeviceCount: 2,
      }),
      'string',
    );
  });

  it('allows a password change while devices are registered', () => {
    assert.equal(
      provider.validateAccountConfigChange({
        previousConfig: previous,
        nextConfig: { ...previous, password: 'other' },
        registeredDeviceCount: 2,
      }),
      null,
    );
  });

  it('allows an email change once no devices are registered', () => {
    assert.equal(
      provider.validateAccountConfigChange({
        previousConfig: previous,
        nextConfig: { ...previous, username: 'new@example.com' },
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

  const passwordRotation = () =>
    reconcile(
      { username: 'you@example.com', password: 'old' },
      { username: 'you@example.com', password: 'new' },
    );
  const usernameChange = () =>
    reconcile(
      { username: 'old@example.com', password: 'pw' },
      { username: 'new@example.com', password: 'pw' },
    );

  it('drops the session on a password rotation', () => {
    const result = passwordRotation();

    assert.equal(result.session_id, undefined);
    assert.equal(result.api_base_url, undefined);
  });

  it('keeps the ingest cursors on a password rotation', () => {
    assert.deepEqual(passwordRotation().sync, RUNTIME.sync);
  });

  it('drops the session when the username changes', () => {
    assert.equal(usernameChange().session_id, undefined);
  });

  it('drops the ingest cursors when the username changes', () => {
    assert.equal(usernameChange().sync, undefined);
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
