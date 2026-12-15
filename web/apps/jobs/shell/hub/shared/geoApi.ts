/**
 * Backend-proxied geo helpers: the browser never calls a geocoding provider
 * itself (reverse lookups go to BigDataCloud, place search to Open-Meteo, both
 * through Go).
 */

import { platformFetch } from '@jobs/platform/api/platformClient';

export interface GeoPlaceResponse {
  countryName?: string;
  countryCode?: string;
  city?: string;
  region?: string;
  regionCode?: string;
}

export async function fetchGeoReverse(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<GeoPlaceResponse | null> {
  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
  });
  return platformFetch<GeoPlaceResponse>(
    `/api/jobs/geo/reverse?${params}`,
    signal ? { signal } : {},
  );
}

/** One global place from `GET /api/jobs/geo/search` (Open-Meteo field names). */
export interface GeoSearchResult {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  country_code?: string;
  country?: string;
  admin1?: string;
  feature_code?: string;
  population?: number;
}

/** Places matching `name` globally (or scoped by optional `countryCode`); null when the lookup failed. */
export async function fetchGeoSearch(
  name: string,
  count: number,
  signal?: AbortSignal,
  countryCode?: string,
): Promise<{ results?: GeoSearchResult[] } | null> {
  const params = new URLSearchParams({ name, count: String(count) });
  if (countryCode && countryCode.length === 2) {
    params.set('countryCode', countryCode.toUpperCase());
  }
  return platformFetch<{ results?: GeoSearchResult[] }>(
    `/api/jobs/geo/search?${params}`,
    signal ? { signal } : {},
  );
}
