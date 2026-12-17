import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createInstance, type TFunction } from 'i18next';

import {
  BRANDED_PROVIDERS,
  getProviderBrand,
  providerBrandLabel,
} from '../providerBrandRegistry.ts';

/** A real i18next `t` over a flat table, so a missing key falls back as in the app. */
function mockT(table: Record<string, string>): TFunction {
  const i18n = createInstance();
  void i18n.init({
    lng: 'en',
    initAsync: false,
    keySeparator: false,
    resources: { en: { translation: table } },
  });
  return i18n.t;
}

function identityOf(provider: string) {
  const read = getProviderBrand(provider).accountIdentity;
  assert.ok(read, `${provider} reads no account identity`);
  return read;
}

/** Nothing an identity that reads only its own config looks at. */
const NO_CONTEXT = { accounts: [], t: mockT({}) };

describe('getProviderBrand', () => {
  it('resolves known providers to a human label', () => {
    assert.equal(getProviderBrand('surepet').label, 'Sure Petcare');
    assert.equal(getProviderBrand('esphome').label, 'ESPHome');
  });

  it('falls back to a neutral tile for unknown providers', () => {
    // Literal `unknown`, empty, and providers this registry has not learned
    // about yet all need a usable tile rather than a throw.
    for (const provider of ['unknown', 'xiaomi', '']) {
      const brand = getProviderBrand(provider);
      assert.ok(brand.label.length > 0, `${provider} has no label`);
      assert.ok(brand.tileColor.length > 0, `${provider} has no tile colour`);
      assert.ok(brand.monogram, `${provider} has no monogram`);
    }
  });

  it('always derives a monogram', () => {
    assert.equal(getProviderBrand('surepet').monogram, 'S');
    assert.equal(getProviderBrand('unknown').monogram, 'UN');
    assert.equal(getProviderBrand('').monogram, 'UN');
  });

  it('gives low-contrast tiles an explicit dark foreground', () => {
    // White on --color-secondary / --color-warning fails WCAG AA.
    assert.ok(getProviderBrand('esphome').tileTextColor);
    assert.ok(getProviderBrand('thingino').tileTextColor);
  });

  it('uses a theme token for every tile colour', () => {
    for (const provider of [...BRANDED_PROVIDERS, 'unknown']) {
      const brand = getProviderBrand(provider);
      assert.match(brand.tileColor, /^var\(--/, `${provider} tile colour`);
    }
  });
});

describe('providerBrandLabel', () => {
  const t = mockT({
    'device_types.camera': 'Cameră',
    'common.unknown': 'Necunoscut',
  });

  it('translates common-noun labels', () => {
    assert.equal(providerBrandLabel(getProviderBrand('camera'), t), 'Cameră');
    assert.equal(
      providerBrandLabel(getProviderBrand('unknown'), t),
      'Necunoscut',
    );
    assert.equal(providerBrandLabel(getProviderBrand(''), t), 'Necunoscut');
  });

  it('leaves brand names alone', () => {
    assert.equal(
      providerBrandLabel(getProviderBrand('surepet'), t),
      'Sure Petcare',
    );
    assert.equal(providerBrandLabel(getProviderBrand('esphome'), t), 'ESPHome');
    assert.equal(providerBrandLabel(getProviderBrand('petkit'), t), 'PetKit');
  });

  it('falls back to English when the locales lack the key', () => {
    // A label key must never render as `settings.whatever` on screen.
    assert.equal(
      providerBrandLabel(getProviderBrand('inference'), t),
      'Inference',
    );
  });

  it('shows an unrecognised provider key as-is', () => {
    assert.equal(providerBrandLabel(getProviderBrand('xiaomi'), t), 'xiaomi');
  });
});

describe('getProviderBrand identities', () => {
  it('exposes an account identity only for providers that have one', () => {
    assert.equal(
      typeof getProviderBrand('surepet').accountIdentity,
      'function',
    );
    assert.equal(getProviderBrand('esphome').accountIdentity, undefined);
    assert.equal(getProviderBrand('unknown').accountIdentity, undefined);
  });

  it('reads identities without throwing on junk config', () => {
    const surepet = identityOf('surepet');
    assert.equal(
      surepet({ email: 'you@example.com' }, NO_CONTEXT),
      'you@example.com',
    );
    for (const junk of [null, undefined, 42, [], 'nope', {}]) {
      assert.equal(surepet(junk, NO_CONTEXT), undefined);
    }

    const petkit = identityOf('petkit');
    assert.equal(
      petkit({ username: 'you@example.com' }, NO_CONTEXT),
      'you@example.com',
    );
    for (const junk of [null, undefined, 42, [], 'nope', {}]) {
      assert.equal(petkit(junk, NO_CONTEXT), undefined);
    }

    const inference = identityOf('inference');
    assert.equal(
      inference({ base_url: 'https://openrouter.ai/api/v1' }, NO_CONTEXT),
      'openrouter.ai',
    );
    assert.equal(inference({ base_url: 'not a url' }, NO_CONTEXT), 'not a url');
    assert.equal(inference({}, NO_CONTEXT), undefined);

    const mqtt = identityOf('mqtt');
    assert.equal(
      mqtt({ url: 'mqtts://broker.local:8883', username: 'hub' }, NO_CONTEXT),
      'broker.local:8883',
    );
    assert.equal(mqtt({ url: 'not a url' }, NO_CONTEXT), 'not a url');
    assert.equal(mqtt({}, NO_CONTEXT), undefined);
  });

  it('never surfaces a secret as the identity line', () => {
    const inference = identityOf('inference');
    const identity = inference(
      {
        api_key: 'sk-super-secret',
        base_url: 'https://openrouter.ai/api/v1',
      },
      NO_CONTEXT,
    );
    assert.ok(!identity?.includes('sk-super-secret'));

    const mqtt = identityOf('mqtt');
    assert.equal(
      mqtt(
        {
          url: 'mqtt://broker.local',
          username: 'hub',
          password: 'hunter2',
        },
        NO_CONTEXT,
      ),
      'broker.local',
    );
  });
});
