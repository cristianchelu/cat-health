import { PETKIT_BASE_URLS } from '../const/endpoints.ts';
import type { RegionInfo } from '../types/region.ts';

export function matchRegion(
  regions: readonly RegionInfo[],
  region: string,
): { gateway: string; countryId: string } | null {
  const normalized = region.trim().toLowerCase();
  if (!normalized) return null;

  if (normalized === 'china' || normalized === 'cn') {
    return { gateway: PETKIT_BASE_URLS.china, countryId: 'cn' };
  }

  for (const entry of regions) {
    if (
      entry.name.toLowerCase() === normalized ||
      entry.id.toLowerCase() === normalized
    ) {
      return {
        gateway: entry.gateway,
        countryId: entry.id.toLowerCase(),
      };
    }
  }

  return null;
}
