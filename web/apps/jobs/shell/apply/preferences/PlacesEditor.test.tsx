/**
 * @vitest-environment happy-dom
 */
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocationPref } from '@jobs/shell/hub/auto-apply/autoApplyApi';

const geo = vi.hoisted(() => ({ fetchGeoSearch: vi.fn() }));
vi.mock('@jobs/shell/hub/shared/geoApi', () => geo);

import { MAX_PLACES, PlacesEditor } from './PlacesEditor';

let latest: { places: LocationPref[]; radius: number | null } = { places: [], radius: null };

function Harness({ initial = [] as LocationPref[] }) {
  const [places, setPlaces] = useState<LocationPref[]>(initial);
  const [radius, setRadius] = useState<number | null>(null);
  latest = { places, radius };
  return (
    <PlacesEditor
      places={places}
      radiusKm={radius}
      onPlacesChange={setPlaces}
      onRadiusChange={setRadius}
    />
  );
}

describe('PlacesEditor', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    geo.fetchGeoSearch.mockResolvedValue({
      results: [{ id: 1, name: 'Austin', admin1: 'Texas', latitude: 30.27, longitude: -97.74 }],
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it('adds a typed place, toggles its modes and removes it', () => {
    render(<Harness />);
    const input = screen.getByRole('combobox', { name: 'Add a place' });
    fireEvent.change(input, { target: { value: 'Boston' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(latest.places).toEqual([{ name: 'Boston', modes: [] }]);

    const modes = screen.getByRole('group', { name: 'Work modes in Boston' });
    fireEvent.click(within(modes).getByRole('button', { name: 'Hybrid' }));
    fireEvent.click(within(modes).getByRole('button', { name: 'On-site' }));
    expect(latest.places[0]!.modes).toEqual(['hybrid', 'on_site']);
    fireEvent.click(within(modes).getByRole('button', { name: 'Hybrid' }));
    expect(latest.places[0]!.modes).toEqual(['on_site']);

    fireEvent.change(input, { target: { value: 'boston' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(latest.places).toHaveLength(1);
    expect(screen.getByRole('status').textContent).toBe('Boston is already in your places.');

    fireEvent.click(screen.getByRole('button', { name: 'Remove Boston' }));
    expect(latest.places).toEqual([]);
    expect(document.activeElement).toBe(input);
    expect(screen.getByRole('status').textContent).toBe('Boston removed.');
  });

  it('picks a suggestion with coordinates, then a radius around it', async () => {
    render(<Harness />);
    const input = screen.getByRole('combobox', { name: 'Add a place' });
    fireEvent.change(input, { target: { value: 'Aus' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(geo.fetchGeoSearch).toHaveBeenCalledWith('Aus', 5, expect.any(AbortSignal));
    await act(() => vi.advanceTimersByTimeAsync(0));
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(latest.places).toEqual([{ name: 'Austin, Texas', modes: [], lat: 30.27, lng: -97.74 }]);
    expect(screen.getByText('of a place picked from the suggestions.')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Also within'), { target: { value: '50' } });
    expect(latest.radius).toBe(50);
  });

  it('stops at ten places', () => {
    const initial = Array.from({ length: MAX_PLACES }, (_, i) => ({
      name: `Place ${i}`,
      modes: [],
    }));
    render(<Harness initial={initial} />);
    expect(
      (screen.getByRole('combobox', { name: 'Add a place' }) as HTMLInputElement).disabled,
    ).toBe(true);
  });
});
