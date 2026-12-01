import {
  PROVIDER_CATEGORIES,
  type ProviderCategory,
  type ProviderInfoDTO,
} from 'shared';
import type { TranslationKey } from '@/lib/translationKey';

export const PROVIDER_CATEGORY_LABEL_KEYS: Record<
  ProviderCategory,
  TranslationKey
> = {
  devices: 'settings.provider_category_devices',
  smart_home: 'settings.provider_category_smart_home',
  service: 'settings.provider_category_service',
};

export interface ProviderCategoryGroup<T> {
  category: ProviderCategory;
  providers: T[];
}

/**
 * Providers under the category each declares, in `PROVIDER_CATEGORIES` order
 * and keeping their own order inside one. A category nothing falls in is left
 * out, so no heading stands over an empty list.
 */
export function groupProvidersByCategory<
  T extends Pick<ProviderInfoDTO, 'category'>,
>(providers: readonly T[]): ProviderCategoryGroup<T>[] {
  return PROVIDER_CATEGORIES.map((category) => ({
    category,
    providers: providers.filter((provider) => provider.category === category),
  })).filter((group) => group.providers.length > 0);
}
