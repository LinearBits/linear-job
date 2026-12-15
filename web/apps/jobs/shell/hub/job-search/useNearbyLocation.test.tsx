// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useNearbyLocation } from './useNearbyLocation';

vi.mock('./nearbyLocation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./nearbyLocation')>()),
  getCurrentPosition: async () => ({ coords: { latitude: 47.6, longitude: -122.3 } }),
  loadPersistedNearby: () => null,
  persistNearby: vi.fn(),
}));

vi.mock('../shared/geoApi', () => ({
  fetchGeoReverse: vi.fn().mockRejectedValue(new Error('503 reverse geocoding is not configured')),
}));

it('keeps GPS radius search active when the server has no reverse geocoding key', async () => {
  const { result } = renderHook(useNearbyLocation);
  await act(async () => {
    await result.current.requestNearby();
  });
  expect(result.current.status).toBe('ready');
  expect(result.current.place).toMatchObject({
    filterQuery: '',
    label: 'Your location',
    latitude: 47.6,
    longitude: -122.3,
  });
  expect(
    result.current.isNearMeActive({ location: '', nearLat: 47.6, nearLng: -122.3 }),
  ).toBe(true);
});
