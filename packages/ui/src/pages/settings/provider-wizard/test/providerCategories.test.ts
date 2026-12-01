import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ProviderInfoDTO } from 'shared';

import { groupProvidersByCategory } from '../providerCategories.ts';

type Listed = Pick<ProviderInfoDTO, 'name' | 'category'>;

const names = (providers: Listed[]) =>
  groupProvidersByCategory(providers).map((group) => [
    group.category,
    group.providers.map((provider) => provider.name),
  ]);

describe('groupProvidersByCategory', () => {
  it('orders the groups as the categories are declared, not as providers arrive', () => {
    assert.deepEqual(
      names([
        { name: 'inference', category: 'service' },
        { name: 'home_assistant', category: 'smart_home' },
        { name: 'surepet', category: 'devices' },
      ]),
      [
        ['devices', ['surepet']],
        ['smart_home', ['home_assistant']],
        ['service', ['inference']],
      ],
    );
  });

  it('keeps providers in their own order inside a category', () => {
    assert.deepEqual(
      names([
        { name: 'mqtt', category: 'service' },
        { name: 'surepet', category: 'devices' },
        { name: 'inference', category: 'service' },
      ]),
      [
        ['devices', ['surepet']],
        ['service', ['mqtt', 'inference']],
      ],
    );
  });

  it('leaves out a category nothing falls in', () => {
    assert.deepEqual(names([{ name: 'mqtt', category: 'service' }]), [
      ['service', ['mqtt']],
    ]);
    assert.deepEqual(names([]), []);
  });
});
