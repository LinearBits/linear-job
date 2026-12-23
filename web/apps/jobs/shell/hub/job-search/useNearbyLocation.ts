import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  clearPersistedNearby,
  coordsOnlyPlace,
  geolocationErrorStatus,
  getCurrentPosition,
  loadPersistedNearby,
  nearbyStatusMessage,
  persistNearby,
  reverseGeocode,
  type NearbyPlace,
  type NearbyStatus,
} from './nearbyLocation';

interface NearbyFilterSnapshot {
  location: string;
  nearLat: number | null;
  nearLng: number | null;
}

export interface UseNearbyLocationResult {
  status: NearbyStatus;
  place: NearbyPlace | null;
  label: string | null;
  message: string | null;
  requestNearby: () => Promise<NearbyPlace | null>;
  clear: () => void;
  /** True when the board filter still reflects the last Near me place. */
  isNearMeActive: (filter: NearbyFilterSnapshot) => boolean;
}

export function useNearbyLocation(): UseNearbyLocationResult {
  const runtime = useAppRuntime();
  // Lazy initializers: loadPersistedNearby is a synchronous localStorage read +
  // JSON.parse, and this hook renders with JobsBoard on every keystroke/scroll.
  const [status, setStatus] = useState<NearbyStatus>(() =>
    loadPersistedNearby(runtime) ? 'ready' : 'idle',
  );
  const [place, setPlace] = useState<NearbyPlace | null>(
    () => loadPersistedNearby(runtime)?.place ?? null,
  );
  const requestVersion = useRef(0);
  useEffect(
    () => () => {
      requestVersion.current += 1;
    },
    [],
  );

  const clear = useCallback(() => {
    requestVersion.current += 1;
    clearPersistedNearby(runtime);
    setPlace(null);
    setStatus('idle');
  }, [runtime]);

  const requestNearby = useCallback(async (): Promise<NearbyPlace | null> => {
    const version = ++requestVersion.current;
    setStatus('requesting');
    try {
      const position = await getCurrentPosition();
      if (version !== requestVersion.current) return null;
      const latitude = position.coords.latitude;
      const longitude = position.coords.longitude;
      // GPS is enough for radius search when reverse geocoding is unavailable.
      let resolved: NearbyPlace;
      try {
        resolved = await reverseGeocode(latitude, longitude);
      } catch {
        resolved = coordsOnlyPlace(latitude, longitude);
      }
      if (version !== requestVersion.current) return null;
      const withCoords: NearbyPlace = {
        ...resolved,
        latitude,
        longitude,
      };
      persistNearby(withCoords, runtime);
      setPlace(withCoords);
      setStatus('ready');
      return withCoords;
    } catch (err) {
      if (version !== requestVersion.current) return null;
      if (err && typeof err === 'object' && 'code' in err) {
        const next = geolocationErrorStatus(err as GeolocationPositionError);
        setStatus(next);
        return null;
      }
      setStatus('error');
      return null;
    }
  }, [runtime]);

  const isNearMeActive = useCallback(
    (filter: NearbyFilterSnapshot) => {
      if (!place) return false;
      const nearLat = filter.nearLat;
      const nearLng = filter.nearLng;
      if (
        place.latitude != null &&
        place.longitude != null &&
        nearLat != null &&
        nearLng != null &&
        Math.abs(nearLat - place.latitude) < 1e-5 &&
        Math.abs(nearLng - place.longitude) < 1e-5
      ) {
        return true;
      }
      const query = place.filterQuery.trim().toLowerCase();
      return Boolean(query && filter.location.trim().toLowerCase() === query);
    },
    [place],
  );

  return {
    status,
    place,
    label: place?.label ?? null,
    message: nearbyStatusMessage(status),
    requestNearby,
    clear,
    isNearMeActive,
  };
}
