import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import i18next from 'i18next';
import type { ProviderAccountDTO, ProviderInfoDTO } from 'shared';

import {
  brokerAccounts,
  brokerOption,
  homeAssistantAccountIdentity,
  homeAssistantDefaultConfigValues,
  homeAssistantToConfig,
  homeAssistantToFormValues,
} from '../homeAssistant/homeAssistantAccountConfig.ts';

const BROKER = 4;

describe('home assistant account config', () => {
  it('round-trips a full config', () => {
    const config = {
      via: { kind: 'mqtt', account_id: BROKER },
      discovery_prefix: 'ha',
      publishing: {
        excluded_pet_groups: [{ pet_id: 1, groups: ['weight', 'food'] }],
        excluded_device_ids: [10],
      },
    };

    assert.deepEqual(
      homeAssistantToConfig(homeAssistantToFormValues(config)),
      config,
    );
  });

  it('holds the broker as the select value it is picked by', () => {
    assert.equal(
      homeAssistantToFormValues({ via: { kind: 'mqtt', account_id: BROKER } })
        .broker_account_id,
      '4',
    );
  });

  it('stores only what was set', () => {
    assert.deepEqual(
      homeAssistantToConfig({
        ...homeAssistantDefaultConfigValues,
        broker_account_id: '4',
        discovery_prefix: '  ',
      }),
      { via: { kind: 'mqtt', account_id: BROKER } },
    );
  });

  it('keeps the publishing selection when only the connection is edited', () => {
    const values = homeAssistantToFormValues({
      via: { kind: 'mqtt', account_id: BROKER },
      publishing: { excluded_device_ids: [10] },
    });

    assert.deepEqual(
      homeAssistantToConfig({ ...values, broker_account_id: '7' }),
      {
        via: { kind: 'mqtt', account_id: 7 },
        publishing: { excluded_device_ids: [10] },
      },
    );
  });

  it('names no broker while none is picked', () => {
    assert.deepEqual(
      homeAssistantToConfig(homeAssistantDefaultConfigValues),
      {},
    );
    assert.deepEqual(homeAssistantToConfig({ broker_account_id: 'nope' }), {});
  });

  it('opens whatever is stored', () => {
    for (const junk of [
      null,
      undefined,
      42,
      [],
      'nope',
      { via: 'mqtt' },
      { via: { kind: 'direct', account_id: BROKER } },
      { via: { kind: 'mqtt', account_id: '4' }, publishing: 'everything' },
    ]) {
      assert.deepEqual(
        homeAssistantToFormValues(junk),
        homeAssistantDefaultConfigValues,
      );
    }
  });
});

describe('home assistant account identity', () => {
  const i18n = i18next.createInstance();
  before(() =>
    i18n.init({
      lng: 'en',
      resources: {
        en: {
          translation: {
            settings: { home_assistant_identity: 'via {{broker}}' },
          },
        },
      },
      interpolation: { escapeValue: false },
    }),
  );
  const accounts = [{ id: BROKER, name: 'Home broker' }];
  const identity = (config: unknown) =>
    homeAssistantAccountIdentity(config, { accounts, t: i18n.t });

  it('names the broker account it publishes through', () => {
    assert.equal(
      identity({ via: { kind: 'mqtt', account_id: BROKER } }),
      'via Home broker',
    );
  });

  it('has no identity when the broker is not among the accounts', () => {
    assert.equal(
      identity({ via: { kind: 'mqtt', account_id: 99 } }),
      undefined,
    );
    for (const junk of [null, undefined, 42, [], 'nope', {}]) {
      assert.equal(identity(junk), undefined);
    }
  });
});

describe('broker choices', () => {
  const account = (id: number, provider: string): ProviderAccountDTO => ({
    id,
    provider,
    name: `Account ${id}`,
    config: {},
    stored_secrets: [],
    enabled: true,
    internal: false,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    health: null,
  });
  const provider = (
    name: string,
    offers_mqtt_transport?: boolean,
  ): ProviderInfoDTO => ({
    name,
    internal: false,
    category: 'service',
    capabilities: { supported_device_types: [], offers_mqtt_transport },
  });

  it('offers the accounts whose provider lends a broker connection', () => {
    const offered = brokerAccounts(
      [account(1, 'broker'), account(2, 'model'), account(3, 'gone')],
      [provider('broker', true), provider('model')],
    );

    assert.deepEqual(
      offered.map((entry) => entry.id),
      [1],
    );
  });

  it('labels a broker with its name and what identifies it', () => {
    assert.deepEqual(
      brokerOption({ id: 4, name: 'Home broker' }, 'broker.local'),
      {
        value: '4',
        label: 'Home broker · broker.local',
      },
    );
    assert.equal(
      brokerOption({ id: 4, name: 'Home broker' }, undefined).label,
      'Home broker',
    );
  });
});
