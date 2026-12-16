import { PETKIT_BASE_URLS } from '../const/endpoints.ts';
import { REGION_SERVER_LABELS } from '../const/headers.ts';
import type { RegionInfo, RegionServerGroup } from '../types/region.ts';

export function groupRegionServers(
  regions: readonly RegionInfo[],
): RegionServerGroup[] {
  const countriesByGateway = new Map<string, string[]>();

  for (const entry of regions) {
    const countries = countriesByGateway.get(entry.gateway) ?? [];
    countries.push(entry.id);
    countriesByGateway.set(entry.gateway, countries);
  }

  const groups: RegionServerGroup[] = [];
  for (const [gateway, countries] of countriesByGateway.entries()) {
    const sortedCountries = [...countries].sort();
    groups.push({
      gateway,
      label: REGION_SERVER_LABELS[gateway] ?? gateway,
      countries: sortedCountries,
      representativeCountry: sortedCountries[0] ?? '',
    });
  }

  if (!groups.some((group) => group.gateway === PETKIT_BASE_URLS.china)) {
    groups.push({
      gateway: PETKIT_BASE_URLS.china,
      label: REGION_SERVER_LABELS[PETKIT_BASE_URLS.china] ?? 'China',
      countries: ['CN'],
      representativeCountry: 'CN',
    });
  }

  return groups.sort((a, b) => a.label.localeCompare(b.label));
}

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
