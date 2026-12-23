import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { resetJobsAccountScopeForTests, setJobsAccountScope } from '@jobs/store/jobsAccountScope';

let runtime = createTestRuntime();

const signedInAs = (userId: string | null) =>
  setJobsAccountScope(
    {
      configured: true,
      loading: false,
      userId,
      isAnonymous: userId === null,
      impersonating: false,
    },
    runtime,
  );
import {
  clearPersistedNearby,
  formatDistanceMi,
  formatNearbyPlace,
  geolocationErrorStatus,
  getCurrentPosition,
  loadPersistedNearby,
  milesToKm,
  nearbyStatusMessage,
  persistNearby,
  placeFromOpenMeteo,
  reverseGeocode,
  searchLocations,
  stateSuggestions,
  suggestionFromOpenMeteo,
} from './nearbyLocation';

describe('formatNearbyPlace', () => {
  it('prefers city with short region code for both filter and label', () => {
    expect(
      formatNearbyPlace({
        city: 'Chicago',
        region: 'Illinois',
        regionCode: 'IL',
        country: 'United States',
      }),
    ).toEqual({
      filterQuery: 'Chicago, IL',
      label: 'Chicago, IL',
      kind: 'city',
      city: 'Chicago',
      region: 'Illinois',
      country: 'United States',
    });
  });

  it('falls back to locality, then region, then country', () => {
    expect(formatNearbyPlace({ locality: 'Brooklyn', country: 'United States' })).toMatchObject({
      filterQuery: 'Brooklyn',
      label: 'Brooklyn, United States',
    });
    expect(formatNearbyPlace({ region: 'California', country: 'United States' })).toMatchObject({
      filterQuery: 'California',
      label: 'California, United States',
    });
    expect(formatNearbyPlace({ country: 'Canada' })).toMatchObject({
      filterQuery: 'Canada',
      label: 'Canada',
    });
    expect(formatNearbyPlace({})).toBeNull();
  });
});

describe('placeFromOpenMeteo', () => {
  it('formats US cities as City, ST with coordinates', () => {
    expect(
      placeFromOpenMeteo({
        id: 1,
        name: 'San Francisco',
        latitude: 37.77,
        longitude: -122.42,
        country_code: 'US',
        country: 'United States',
        admin1: 'California',
        feature_code: 'PPLA2',
      }),
    ).toMatchObject({
      filterQuery: 'San Francisco, CA',
      label: 'San Francisco, CA',
      city: 'San Francisco',
      latitude: 37.77,
      longitude: -122.42,
    });
  });

  it('maps countries and admin1 regions', () => {
    expect(
      placeFromOpenMeteo({
        id: 2,
        name: 'Germany',
        latitude: 51.16,
        longitude: 10.45,
        country_code: 'DE',
        feature_code: 'PCLI',
      }),
    ).toMatchObject({ filterQuery: 'Germany', label: 'Germany', latitude: 51.16 });

    expect(
      placeFromOpenMeteo({
        id: 3,
        name: 'California',
        latitude: 36.77,
        longitude: -119.41,
        country_code: 'US',
        country: 'United States',
        feature_code: 'ADM1',
      }),
    ).toMatchObject({
      filterQuery: 'California',
      label: 'California, United States',
      region: 'California',
    });

    // A non-US region keeps its country so the board can tell Ontario,
    // Canada from Ontario, California.
    expect(
      placeFromOpenMeteo({
        id: 4,
        name: 'Ontario',
        latitude: 50,
        longitude: -85,
        country_code: 'CA',
        country: 'Canada',
        feature_code: 'ADM1',
      }),
    ).toMatchObject({ filterQuery: 'Ontario, Canada', kind: 'region' });

    // A non-US city keeps its country even when the geocoder names a region.
    expect(
      placeFromOpenMeteo({
        id: 5,
        name: 'Lyon',
        latitude: 45.76,
        longitude: 4.84,
        country_code: 'FR',
        country: 'France',
        admin1: 'Auvergne-Rhône-Alpes',
        feature_code: 'PPLA',
      }),
    ).toMatchObject({
      filterQuery: 'Lyon, Auvergne-Rhône-Alpes, France',
      label: 'Lyon, Auvergne-Rhône-Alpes',
    });
  });
});

describe('searchLocations', () => {
  it('returns global cities, country presets, and dedupes hits', async () => {
    const austin = {
      id: 1,
      name: 'Austin',
      latitude: 30.27,
      longitude: -97.74,
      country_code: 'US',
      country: 'United States',
      admin1: 'Texas',
      feature_code: 'PPLA',
    };
    const searchGeo = vi.fn().mockResolvedValue({
      results: [
        austin,
        { ...austin, id: 2 },
        {
          id: 3,
          name: 'Berlin',
          latitude: 52.52,
          longitude: 13.4,
          country_code: 'DE',
          country: 'Germany',
          admin1: 'Berlin',
          feature_code: 'PPLC',
        },
      ],
    });
    const rows = await searchLocations('Aus', { searchGeo });
    expect(searchGeo).toHaveBeenCalledWith('Aus', 6, undefined);
    // Country preset ('Australia', 'Austria') + deduplicated global hits (Austin, TX & Berlin, Germany)
    expect(rows.map((r) => r.place.label)).toEqual([
      'Australia',
      'Austria',
      'Austin, TX',
      'Berlin, Germany',
    ]);
    expect(rows[2]?.place.kind).toBe('city');
    expect(rows[0]?.place.kind).toBe('country');
    expect(
      suggestionFromOpenMeteo({
        id: 10,
        name: 'Chicago',
        latitude: 41.88,
        longitude: -87.63,
        country_code: 'US',
        country: 'United States',
        admin1: 'Illinois',
        feature_code: 'PPLA2',
      }),
    ).toMatchObject({
      place: { label: 'Chicago, IL' },
      detail: 'Illinois, United States',
    });
  });

  it('puts whole US states the text names ahead of same-named towns', async () => {
    const searchGeo = vi.fn().mockResolvedValue({
      results: [
        {
          id: 7,
          name: 'Texas',
          latitude: 32.0,
          longitude: -85.0,
          country_code: 'US',
          country: 'United States',
          admin1: 'Alabama',
          feature_code: 'PPL',
        },
      ],
    });
    const rows = await searchLocations('texas', { searchGeo });
    expect(rows.map((row) => row.place.label)).toEqual(['Texas, United States', 'Texas, AL']);
    expect(rows[0]).toMatchObject({ place: { filterQuery: 'Texas', region: 'Texas' } });
    expect(stateSuggestions('ny').map((row) => row.place.region)).toEqual(['New York']);
    expect(stateSuggestions('new').map((row) => row.place.region)).toEqual([
      'New Hampshire',
      'New Jersey',
    ]);
    expect(stateSuggestions('xx')).toEqual([]);
  });

  it('returns empty for short queries and throws when the lookup fails', async () => {
    await expect(searchLocations('B')).resolves.toEqual([]);
    await expect(
      searchLocations('Berlin', { searchGeo: vi.fn().mockResolvedValue(null) }),
    ).rejects.toThrow(/failed/);
  });

  it('keeps local state and country matches when the geocoder fails', async () => {
    const down = vi.fn().mockRejectedValue(new Error('429'));
    const rows = await searchLocations('Texas', { searchGeo: down });
    expect(rows.map((row) => row.place.filterQuery)).toEqual(['Texas']);
    const empty = await searchLocations('Canada', { searchGeo: vi.fn().mockResolvedValue(null) });
    expect(empty.map((row) => row.place.filterQuery)).toEqual(['Canada']);
  });

  it('suggests world regions, metro areas and remote regions by name', async () => {
    const searchGeo = vi.fn().mockResolvedValue({ results: [] });
    const first = async (q: string) => (await searchLocations(q, { searchGeo }))[0]?.place;
    expect(await first('emea')).toMatchObject({ filterQuery: 'EMEA', kind: 'region' });
    expect(await first('latam')).toMatchObject({ filterQuery: 'Latin America', kind: 'region' });
    expect(await first('dfw')).toMatchObject({ filterQuery: 'DFW', kind: 'region' });
    expect(await first('Research Tri')).toMatchObject({ filterQuery: 'Research Triangle' });
    expect((await first('apac'))?.latitude).toBeUndefined();
    expect(await first('remote eu')).toMatchObject({
      filterQuery: 'Remote, Europe',
      label: 'Remote · Europe',
      kind: 'remote',
    });
  });

  it('offers Remote first and drops towns named Remote', async () => {
    const searchGeo = vi.fn().mockResolvedValue({
      results: [
        {
          id: 9,
          name: 'Remote',
          latitude: 43,
          longitude: -123.9,
          country_code: 'US',
          country: 'United States',
          admin1: 'Oregon',
          feature_code: 'PPL',
        },
      ],
    });
    const rows = await searchLocations('Remo', { searchGeo });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.place).toMatchObject({ filterQuery: 'Remote', kind: 'remote' });
    expect(rows[0]?.place.latitude).toBeUndefined();

    const scoped = await searchLocations('remote uk', { searchGeo });
    expect(scoped[0]?.place).toMatchObject({
      filterQuery: 'Remote, United Kingdom',
      label: 'Remote · United Kingdom',
      kind: 'remote',
    });
  });
});

describe('reverseGeocode', () => {
  it('returns a place from a successful backend geo response', async () => {
    const fetchGeo = vi.fn().mockResolvedValue({
      city: 'Seattle',
      region: 'Washington',
      regionCode: 'WA',
      countryName: 'United States',
      countryCode: 'US',
    });
    await expect(reverseGeocode(47.6, -122.3, fetchGeo)).resolves.toMatchObject({
      filterQuery: 'Seattle, WA',
      label: 'Seattle, WA',
      countryCode: 'US',
    });
    expect(fetchGeo).toHaveBeenCalledWith(47.6, -122.3);
  });

  it('throws when the API fails or returns no place', async () => {
    await expect(reverseGeocode(1, 2, vi.fn().mockResolvedValue(null))).rejects.toThrow(/failed/);
    await expect(reverseGeocode(1, 2, vi.fn().mockResolvedValue({}))).rejects.toThrow(
      /Could not resolve/,
    );
  });
});

describe('nearby persistence', () => {
  afterEach(() => {
    localStorage.clear();
    resetJobsAccountScopeForTests(runtime);
    runtime = createTestRuntime();
  });

  it('keeps one account’s Near me place from the next person on this browser', () => {
    signedInAs('user-a');
    persistNearby(
      formatNearbyPlace({ city: 'Denver', region: 'Colorado', regionCode: 'CO' })!,
      runtime,
    );
    expect(loadPersistedNearby(runtime)?.place.label).toBe('Denver, CO');
    signedInAs(null);
    expect(loadPersistedNearby(runtime)).toBeNull();
    signedInAs('user-b');
    expect(loadPersistedNearby(runtime)).toBeNull();
    expect(localStorage.getItem(STORAGE_KEYS.HUB_NEARBY_LOCATION)).toBeNull();
  });

  it('does not file a Near me place under the guest before auth answers', () => {
    setJobsAccountScope(
      {
        configured: true,
        loading: true,
        userId: null,
        isAnonymous: true,
        impersonating: false,
      },
      runtime,
    );
    persistNearby(
      formatNearbyPlace({ city: 'Denver', region: 'Colorado', regionCode: 'CO' })!,
      runtime,
    );
    expect(localStorage.getItem(STORAGE_KEYS.HUB_NEARBY_LOCATION)).toBeNull();
  });

  it('round-trips place through localStorage', () => {
    const place = formatNearbyPlace({ city: 'Denver', region: 'Colorado', regionCode: 'CO' })!;
    persistNearby(place, runtime);
    expect(loadPersistedNearby(runtime)?.place).toEqual(place);
    clearPersistedNearby(runtime);
    expect(loadPersistedNearby(runtime)).toBeNull();
  });

  it('restores coordinates when the place-name lookup failed', () => {
    const place = {
      filterQuery: '',
      label: 'Your location',
      city: '',
      region: '',
      country: '',
      latitude: 41.88,
      longitude: -87.63,
    };
    persistNearby(place, runtime);
    expect(loadPersistedNearby(runtime)?.place).toEqual(place);
  });
});

describe('distance helpers', () => {
  it('converts miles to km and formats distance labels', () => {
    expect(milesToKm(50)).toBeCloseTo(80.467, 2);
    expect(formatDistanceMi(1.609344)).toBe('1.0 mi');
    expect(formatDistanceMi(80)).toBe('50 mi');
  });
});

describe('geolocation helpers', () => {
  it('maps permission and availability errors', () => {
    expect(
      geolocationErrorStatus({
        code: 1,
        message: 'denied',
        PERMISSION_DENIED: 1,
        POSITION_UNAVAILABLE: 2,
        TIMEOUT: 3,
      }),
    ).toBe('denied');
    expect(
      geolocationErrorStatus({
        code: 2,
        message: 'unavailable',
        PERMISSION_DENIED: 1,
        POSITION_UNAVAILABLE: 2,
        TIMEOUT: 3,
      }),
    ).toBe('unavailable');
    expect(nearbyStatusMessage('denied')).toMatch(/permission denied/i);
  });

  it('resolves getCurrentPosition from the geolocation API', async () => {
    const position = {
      coords: { latitude: 41.88, longitude: -87.63 },
    } as GeolocationPosition;
    const geolocation = {
      getCurrentPosition: (ok: PositionCallback) => ok(position),
    } as Geolocation;
    await expect(getCurrentPosition(geolocation)).resolves.toBe(position);
  });

  it('rejects when geolocation is missing', async () => {
    await expect(getCurrentPosition(undefined)).rejects.toMatchObject({ code: 2 });
  });
});
