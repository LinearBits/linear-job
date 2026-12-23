/**
 * Nearby location helpers for Hub Jobs.
 *
 * Phase 1: browser geolocation → reverse-geocode → free-text `filter.location` (ILIKE).
 * Phase 2: also keep lat/lng from the browser fix so the board can request
 * `lat`/`lng`/`radiusKm` + `sort=distance` (true nearby) when jobs are geocoded.
 */

import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import type { AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import {
  jobsAccountScope,
  jobsAccountScopeWritable,
  scopedJobsKey,
} from '@jobs/store/jobsAccountScope';
import {
  fetchGeoReverse,
  fetchGeoSearch,
  type GeoPlaceResponse,
  type GeoSearchResult,
} from '../shared/geoApi';
import { AREA_PRESETS, GLOBAL_COUNTRY_PRESETS, US_STATE_ABBR } from './nearbyLocationPresets';

export type NearbyStatus = 'idle' | 'requesting' | 'ready' | 'denied' | 'unavailable' | 'error';

export interface NearbyPlace {
  /** Coarse string for `JobSearchQuery.location` (e.g. "Chicago, IL" or "London, United Kingdom"). */
  filterQuery: string;
  /** Human label, e.g. "Chicago, IL" or "London, United Kingdom". */
  label: string;
  /**
   * Place granularity: only `city` picks activate radius filtering; states and
   * countries filter whole regions, and `remote` asks for remote roles.
   */
  kind?: 'city' | 'region' | 'country' | 'remote';
  city: string;
  region: string;
  country: string;
  /** ISO 3166-1 alpha-2 when available (from reverse geocode / Open-Meteo). */
  countryCode?: string;
  /** Browser GPS or city coordinates used for radius search (Phase 2). */
  latitude?: number;
  longitude?: number;
}

export interface NearbyPersisted {
  place: NearbyPlace;
  savedAt: number;
}

/** A place from the backend's location search (Open-Meteo's shape). */
export type OpenMeteoGeocodeResult = GeoSearchResult;

export interface LocationSuggestion {
  id: string;
  place: NearbyPlace;
  /** Secondary line under the label (country / region). */
  detail: string;
}

export function formatNearbyPlace(raw: {
  city?: string | undefined;
  locality?: string | undefined;
  region?: string | undefined;
  regionCode?: string | undefined;
  country?: string | undefined;
  countryCode?: string | undefined;
}): NearbyPlace | null {
  const city = (raw.city || raw.locality || '').trim();
  const region = (raw.region || '').trim();
  const regionCode = (raw.regionCode || '').trim();
  const country = (raw.country || '').trim();
  const countryCode = (raw.countryCode || '').trim().toUpperCase() || undefined;

  const shortRegion =
    regionCode && /^[A-Z]{2,3}$/i.test(regionCode) ? regionCode.toUpperCase() : region;

  const withCode = <T extends NearbyPlace>(place: T): T =>
    countryCode ? { ...place, countryCode } : place;

  if (city) {
    const label = shortRegion ? `${city}, ${shortRegion}` : country ? `${city}, ${country}` : city;
    // US places filter as "City, ST", the way ATS boards write them. Anywhere
    // else the country stays in the filter, so London, UK is not London, ON
    // and a region the board does not know still narrows by country.
    const isUS =
      countryCode === 'US' || country === 'United States' || (!country && Boolean(shortRegion));
    const filterQuery =
      isUS || !country
        ? shortRegion
          ? `${city}, ${shortRegion}`
          : city
        : region && region !== city && region !== country
          ? `${city}, ${region}, ${country}`
          : `${city}, ${country}`;
    return withCode({ filterQuery, label, kind: 'city', city, region, country });
  }

  if (region) {
    const label = country ? `${region}, ${country}` : region;
    // A US state filters by its own name ("Texas" also matches ", TX"); any
    // other region keeps its country so "Victoria" or "Georgia" stay put.
    const isUS = countryCode === 'US' || country === 'United States';
    const filterQuery = !isUS && country && country !== region ? `${region}, ${country}` : region;
    return withCode({ filterQuery, label, kind: 'region', city: '', region, country });
  }

  if (country) {
    return withCode({
      filterQuery: country,
      label: country,
      kind: 'country',
      city: '',
      region: '',
      country,
    });
  }

  return null;
}

/** Map backend `/api/jobs/geo/*` (or legacy BigDataCloud-shaped) payload → NearbyPlace. */
function placeFromGeoResponse(data: GeoPlaceResponse): NearbyPlace | null {
  return formatNearbyPlace({
    city: data.city,
    region: data.region,
    regionCode: data.regionCode,
    country: data.countryName,
    countryCode: data.countryCode,
  });
}

function usRegionCode(
  admin1: string | undefined,
  countryCode: string | undefined,
): string | undefined {
  if (!admin1 || (countryCode && countryCode.toUpperCase() !== 'US')) return undefined;
  return US_STATE_ABBR[admin1];
}

function withCoords(
  place: NearbyPlace | null,
  latitude: number,
  longitude: number,
): NearbyPlace | null {
  if (!place) return null;
  return { ...place, latitude, longitude };
}

/**
 * Map an Open-Meteo geocode hit into a NearbyPlace used by the jobs filter.
 * Cities prefer "City, ST" (US) so ILIKE matches common ATS location strings.
 */
export function placeFromOpenMeteo(result: OpenMeteoGeocodeResult): NearbyPlace | null {
  const feature = (result.feature_code || '').toUpperCase();
  const name = (result.name || '').trim();
  const country = (result.country || '').trim();
  const admin1 = (result.admin1 || '').trim();
  const regionCode = usRegionCode(admin1 || name, result.country_code);

  if (!name) return null;

  const countryCode = (result.country_code || '').trim().toUpperCase() || undefined;

  // Countries (PCLI / PCLD / …) and top-level admin regions.
  if (feature.startsWith('PCL')) {
    return withCoords(
      formatNearbyPlace({ country: name || country, countryCode }),
      result.latitude,
      result.longitude,
    );
  }
  if (feature === 'ADM1') {
    return withCoords(
      formatNearbyPlace({
        region: name,
        regionCode: usRegionCode(name, result.country_code),
        country,
        countryCode,
      }),
      result.latitude,
      result.longitude,
    );
  }

  // Drop redundant admin1 when it repeats the city name (e.g. Berlin / Berlin).
  const region = admin1 && admin1.toLowerCase() !== name.toLowerCase() ? admin1 : '';
  return withCoords(
    formatNearbyPlace({
      city: name,
      region,
      regionCode: region ? regionCode : undefined,
      country,
      countryCode,
    }),
    result.latitude,
    result.longitude,
  );
}

export function suggestionFromOpenMeteo(result: OpenMeteoGeocodeResult): LocationSuggestion | null {
  const place = placeFromOpenMeteo(result);
  if (!place) return null;
  const detailParts: string[] = [];
  if (place.region && !place.label.includes(place.region)) detailParts.push(place.region);
  if (place.country && !place.label.includes(place.country)) detailParts.push(place.country);
  return {
    id: String(result.id),
    place,
    detail: detailParts.join(', '),
  };
}

export type SearchGeo = typeof fetchGeoSearch;

/** Regions and metro areas matching the user's text (exact alias, or a 4+ letter prefix). */
function areaSuggestions(
  query: string,
  { limit = 2, worldOnly = false }: { limit?: number; worldOnly?: boolean } = {},
): LocationSuggestion[] {
  const q = query.trim().replace(/\s+/g, ' ').toLowerCase();
  if (q.length < 2) return [];
  const out: LocationSuggestion[] = [];
  for (const area of AREA_PRESETS) {
    if (worldOnly && area.kind !== 'world') continue;
    const hit = area.aliases.some((alias) => alias === q || (q.length >= 4 && alias.startsWith(q)));
    if (!hit) continue;
    out.push({
      id: `area:${area.label}`,
      place: {
        filterQuery: area.label,
        label: area.label,
        kind: 'region',
        city: '',
        region: area.label,
        country: '',
      },
      detail: area.detail,
    });
    if (out.length >= limit) break;
  }
  return out;
}

/** Countries matching the user's text (prefix or alias like "uk", "usa"). */
function countrySuggestions(query: string, limit = 2): LocationSuggestion[] {
  const q = query.trim().replace(/\s+/g, ' ').toLowerCase();
  if (q.length < 2) return [];
  const out: LocationSuggestion[] = [];
  for (const entry of GLOBAL_COUNTRY_PRESETS) {
    const byName = q.length >= 3 && entry.name.toLowerCase().startsWith(q);
    const byAlias =
      entry.aliases?.some((a) => a === q || (q.length >= 3 && a.startsWith(q))) ?? false;
    if (!byName && !byAlias) continue;
    const place = formatNearbyPlace({ country: entry.name, countryCode: entry.code });
    if (!place) continue;
    out.push({ id: `country:${entry.code}`, place, detail: `Country · ${entry.code}` });
    if (out.length >= limit) break;
  }
  return out;
}

const REMOTE_WORDS = ['remote', 'anywhere', 'worldwide', 'work from home', 'wfh'] as const;

function remotePlace(country?: { name: string; code: string }): NearbyPlace {
  return {
    filterQuery: country ? `Remote, ${country.name}` : 'Remote',
    label: country ? `Remote · ${country.name}` : 'Remote',
    kind: 'remote',
    city: '',
    region: '',
    country: country?.name ?? '',
    ...(country ? { countryCode: country.code } : {}),
  };
}

/**
 * "Remote" as a place: typing "rem…" must never pick a town called Remote
 * (Oregon) and start a radius search around it. "Remote US" / "remote uk"
 * scope remote roles to that country.
 */
function remoteSuggestions(query: string): LocationSuggestion[] {
  const q = query.trim().replace(/\s+/g, ' ').toLowerCase();
  if (q.length < 3) return [];
  const word = REMOTE_WORDS.find((w) => w.startsWith(q) || q.startsWith(`${w} `));
  if (!word) return [];
  const rest = q.startsWith(`${word} `) ? q.slice(word.length + 1).replace(/^[-,·\s]+/, '') : '';
  if (rest) {
    const country = countrySuggestions(rest, 1)[0];
    if (country) {
      const place = remotePlace({
        name: country.place.country,
        code: country.place.countryCode ?? '',
      });
      return [
        {
          id: `remote:${country.place.countryCode}`,
          place,
          detail: 'Remote roles in this country',
        },
      ];
    }
    const area = areaSuggestions(rest, { limit: 1, worldOnly: true })[0];
    if (!area) return [];
    return [
      {
        id: `remote:${area.place.label}`,
        place: {
          ...remotePlace(),
          filterQuery: `Remote, ${area.place.label}`,
          label: `Remote · ${area.place.label}`,
        },
        detail: 'Remote roles in this region',
      },
    ];
  }
  return [{ id: 'remote', place: remotePlace(), detail: 'Remote roles anywhere' }];
}

/**
 * Global places (cities, US states, countries) for location autocomplete,
 * proxied through `/api/jobs/geo/search`. Remote, country and state matches
 * come from local tables first, so they survive a geocoder outage.
 */
export async function searchLocations(
  query: string,
  opts: { count?: number; searchGeo?: SearchGeo; signal?: AbortSignal } = {},
): Promise<LocationSuggestion[]> {
  const q = query.trim();
  if (q.length < 2) return [];

  const local: LocationSuggestion[] = [
    ...remoteSuggestions(q),
    ...areaSuggestions(q),
    ...countrySuggestions(q),
    ...stateSuggestions(q),
  ];

  let data: Awaited<ReturnType<SearchGeo>> = null;
  try {
    data = await (opts.searchGeo ?? fetchGeoSearch)(q, opts.count ?? 6, opts.signal);
  } catch (err) {
    if ((err instanceof DOMException && err.name === 'AbortError') || local.length === 0) throw err;
  }
  if (!data) {
    if (local.length > 0) return local;
    throw new Error('Location search failed');
  }
  const seen = new Set<string>();
  const out: LocationSuggestion[] = [...local];
  for (const row of out) {
    seen.add(row.place.label.toLowerCase());
    seen.add(row.place.filterQuery.toLowerCase());
  }
  for (const row of data.results ?? []) {
    const suggestion = suggestionFromOpenMeteo(row);
    if (!suggestion) continue;
    // A town named "Remote" is never what a job seeker means.
    if ((REMOTE_WORDS as readonly string[]).includes(suggestion.place.city.toLowerCase())) continue;
    const label = suggestion.place.label.toLowerCase();
    const filterQuery = suggestion.place.filterQuery.toLowerCase();
    if (seen.has(label) || seen.has(filterQuery)) continue;
    seen.add(label);
    seen.add(filterQuery);
    out.push(suggestion);
  }
  return out;
}

/** US states whose name starts with the text (3+ letters) or whose postal code it is. */
export function stateSuggestions(query: string, limit = 2): LocationSuggestion[] {
  const q = query.trim().replace(/\s+/g, ' ').toLowerCase();
  if (q.length < 2) return [];
  const out: LocationSuggestion[] = [];
  for (const [name, code] of Object.entries(US_STATE_ABBR)) {
    const byCode = q.length === 2 && q === code.toLowerCase();
    const byName = q.length >= 3 && name.toLowerCase().startsWith(q);
    if (!byCode && !byName) continue;
    const place = formatNearbyPlace({
      region: name,
      regionCode: code,
      country: 'United States',
      countryCode: 'US',
    });
    if (!place) continue;
    out.push({ id: `state:${code}`, place, detail: `State · ${code}` });
    if (out.length >= limit) break;
  }
  return out;
}

export type FetchGeoReverse = typeof fetchGeoReverse;

export async function reverseGeocode(
  latitude: number,
  longitude: number,
  fetchGeo: FetchGeoReverse = fetchGeoReverse,
): Promise<NearbyPlace> {
  const data = await fetchGeo(latitude, longitude);
  if (!data) {
    throw new Error('Reverse geocode failed');
  }
  const place = placeFromGeoResponse(data);
  if (!place) {
    throw new Error('Could not resolve a place name for this location');
  }
  return place;
}

export function loadPersistedNearby(
  runtime: AppRuntime = currentAppRuntime(),
): NearbyPersisted | null {
  try {
    const raw = localStorage.getItem(
      scopedJobsKey(STORAGE_KEYS.HUB_NEARBY_LOCATION, jobsAccountScope(runtime)),
    );
    if (!raw) return null;
    const parsed = JSON.parse(raw) as NearbyPersisted;
    if (typeof parsed?.place?.filterQuery !== 'string' || !parsed.place.label) return null;
    const lat = parsed.place.latitude;
    const lng = parsed.place.longitude;
    if (
      (lat !== undefined && (!Number.isFinite(lat) || lat < -90 || lat > 90)) ||
      (lng !== undefined && (!Number.isFinite(lng) || lng < -180 || lng > 180)) ||
      (!parsed.place.filterQuery.trim() && (lat === undefined || lng === undefined))
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** Default nearby radius in miles (UI pills: 25 / 50 / 100). */
export const DEFAULT_NEARBY_RADIUS_MI = 50;

export function milesToKm(miles: number): number {
  return miles * 1.609344;
}

export function formatDistanceMi(distanceKm: number): string {
  const mi = distanceKm / 1.609344;
  if (mi < 10) return `${mi.toFixed(1)} mi`;
  return `${Math.round(mi)} mi`;
}

export function persistNearby(place: NearbyPlace, runtime: AppRuntime = currentAppRuntime()): void {
  // Whose place this is is not known until auth answers: keep it out of the guest key.
  if (!jobsAccountScopeWritable(runtime)) return;
  try {
    const payload: NearbyPersisted = { place, savedAt: Date.now() };
    localStorage.setItem(
      scopedJobsKey(STORAGE_KEYS.HUB_NEARBY_LOCATION, jobsAccountScope(runtime)),
      JSON.stringify(payload),
    );
  } catch {
    /* ignore quota / private mode */
  }
}

export function clearPersistedNearby(runtime: AppRuntime = currentAppRuntime()): void {
  if (!jobsAccountScopeWritable(runtime)) return;
  try {
    localStorage.removeItem(
      scopedJobsKey(STORAGE_KEYS.HUB_NEARBY_LOCATION, jobsAccountScope(runtime)),
    );
  } catch {
    /* ignore */
  }
}

export function geolocationErrorStatus(error: GeolocationPositionError): NearbyStatus {
  if (error.code === error.PERMISSION_DENIED) return 'denied';
  if (error.code === error.POSITION_UNAVAILABLE) return 'unavailable';
  if (error.code === error.TIMEOUT) return 'unavailable';
  return 'error';
}

export function nearbyStatusMessage(status: NearbyStatus): string | null {
  switch (status) {
    case 'denied':
      return 'Location permission denied. Type a city instead, or enable location in browser settings.';
    case 'unavailable':
      return typeof window !== 'undefined' && !window.isSecureContext
        ? 'Location needs HTTPS (or localhost). Open the secure site, or type a city.'
        : 'Couldn’t determine your location. Check that location services are on, or type a city.';
    case 'error':
      return 'Something went wrong resolving your location. Try again or type a city.';
    default:
      return null;
  }
}

/** Fallback place when GPS works but reverse-geocode is blocked/unavailable. */
export function coordsOnlyPlace(latitude: number, longitude: number): NearbyPlace {
  return {
    filterQuery: '',
    label: 'Your location',
    city: '',
    region: '',
    country: '',
    latitude,
    longitude,
  };
}

function makePositionError(code: number, message: string): GeolocationPositionError {
  return {
    code,
    message,
    PERMISSION_DENIED: 1,
    POSITION_UNAVAILABLE: 2,
    TIMEOUT: 3,
  };
}

export function getCurrentPosition(
  geolocation: Geolocation | undefined = typeof navigator !== 'undefined'
    ? navigator.geolocation
    : undefined,
): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      reject(makePositionError(2, 'Geolocation requires a secure context (HTTPS or localhost)'));
      return;
    }
    if (!geolocation?.getCurrentPosition) {
      reject(makePositionError(2, 'Geolocation unavailable'));
      return;
    }
    geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: false,
      timeout: 12_000,
      maximumAge: 5 * 60_000,
    });
  });
}
