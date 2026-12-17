/**
 * Geo lookup helpers (retired backend proxy in Zero-Crawl mode; returns empty
 * results so local location matching works with zero 404 network traffic).
 */

export interface GeoPlaceResponse {
  countryName?: string;
  countryCode?: string;
  city?: string;
  region?: string;
  regionCode?: string;
}

export async function fetchGeoReverse(
  _latitude: number,
  _longitude: number,
  _signal?: AbortSignal,
): Promise<GeoPlaceResponse | null> {
  return null;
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
  _name: string,
  _count: number,
  _signal?: AbortSignal,
  _countryCode?: string,
): Promise<{ results?: GeoSearchResult[] } | null> {
  return { results: [] };
}
