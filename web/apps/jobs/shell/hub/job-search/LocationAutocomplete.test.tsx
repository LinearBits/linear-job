/**
 * @vitest-environment happy-dom
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocationAutocomplete } from './LocationAutocomplete';
import { searchLocations } from './nearbyLocation';

vi.mock('./nearbyLocation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./nearbyLocation')>();
  return {
    ...actual,
    searchLocations: vi.fn(),
  };
});

const mockSearchLocations = vi.mocked(searchLocations);

describe('LocationAutocomplete', () => {
  beforeEach(() => {
    mockSearchLocations.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('clears the selected location before leaving the field on Escape', () => {
    const onChange = vi.fn();
    const props = { onChange, onSelectPlace: vi.fn() };
    const view = render(<LocationAutocomplete value="Austin" {...props} />);
    const input = screen.getByRole('combobox', { name: 'Filter by location' });
    input.focus();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onChange).toHaveBeenCalledWith('');
    expect(document.activeElement).toBe(input);
    view.rerender(<LocationAutocomplete value="" {...props} />);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(document.activeElement).not.toBe(input);
  });

  it('shows suggestions after typing and selects a place', async () => {
    mockSearchLocations.mockResolvedValue([
      {
        id: '1',
        place: {
          filterQuery: 'Chicago, IL',
          label: 'Chicago, IL',
          city: 'Chicago',
          region: 'Illinois',
          country: 'United States',
          latitude: 41.88,
          longitude: -87.63,
        },
        detail: 'Illinois, United States',
      },
    ]);

    const onChange = vi.fn();
    const onSelectPlace = vi.fn();
    render(<LocationAutocomplete value="Chi" onChange={onChange} onSelectPlace={onSelectPlace} />);
    fireEvent.focus(screen.getByRole('combobox', { name: 'Filter by location' }));

    const option = await screen.findByRole('option', { name: /Chicago, IL/i });
    fireEvent.mouseDown(within(option).getByRole('button'));
    expect(onSelectPlace).toHaveBeenCalledWith(
      expect.objectContaining({ filterQuery: 'Chicago, IL', latitude: 41.88 }),
    );
  });

  it('clears stale options and keeps the list closed after Escape', async () => {
    const chicago = {
      id: '1',
      detail: 'United States',
      place: {
        filterQuery: 'Chicago, IL',
        label: 'Chicago',
        city: 'Chicago',
        region: 'Illinois',
        country: 'United States',
      },
    };
    const london = {
      id: '2',
      detail: 'United Kingdom',
      place: {
        filterQuery: 'London, UK',
        label: 'London',
        city: 'London',
        region: '',
        country: 'United Kingdom',
      },
    };
    let finish!: (rows: [typeof london]) => void;
    mockSearchLocations.mockResolvedValueOnce([chicago]).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const onSelectPlace = vi.fn();
    const onChange = vi.fn();
    const view = render(
      <LocationAutocomplete value="Chi" onChange={onChange} onSelectPlace={onSelectPlace} />,
    );
    const input = screen.getByRole('combobox', { name: 'Filter by location' });
    fireEvent.focus(input);
    await screen.findByRole('option', { name: /Chicago/ });
    fireEvent.change(input, { target: { value: 'Lon' } });
    view.rerender(
      <LocationAutocomplete value="Lon" onChange={onChange} onSelectPlace={onSelectPlace} />,
    );
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelectPlace).not.toHaveBeenCalled();
    await waitFor(() => expect(mockSearchLocations).toHaveBeenCalledTimes(2));
    fireEvent.keyDown(input, { key: 'Escape' });
    await act(async () => finish([london]));
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('option', { name: /London/ })).toBeNull();
  });

  it('selects the highlighted suggestion with Enter', async () => {
    mockSearchLocations.mockResolvedValue([
      {
        id: '1',
        place: {
          filterQuery: 'Austin, TX',
          label: 'Austin, TX',
          city: 'Austin',
          region: 'Texas',
          country: 'United States',
          latitude: 30.27,
          longitude: -97.74,
        },
        detail: 'Texas, United States',
      },
      {
        id: '2',
        place: {
          filterQuery: 'Austin',
          label: 'Austin, Australia',
          city: 'Austin',
          region: '',
          country: 'Australia',
          latitude: -21.7,
          longitude: 115.88,
        },
        detail: '',
      },
    ]);

    const onSelectPlace = vi.fn();
    render(<LocationAutocomplete value="Aus" onChange={vi.fn()} onSelectPlace={onSelectPlace} />);

    const input = await screen.findByRole('combobox', { name: 'Filter by location' });
    fireEvent.focus(input);
    await screen.findByRole('option', { name: /Austin, TX/i });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(onSelectPlace).toHaveBeenCalledWith(
        expect.objectContaining({ filterQuery: 'Austin', country: 'Australia' }),
      ),
    );
  });

  it('forwards free-text changes without selecting a place', () => {
    const onChange = vi.fn();
    render(<LocationAutocomplete value="" onChange={onChange} onSelectPlace={vi.fn()} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Filter by location' }), {
      target: { value: 'Remote' },
    });
    expect(onChange).toHaveBeenCalledWith('Remote');
    expect(mockSearchLocations).not.toHaveBeenCalled();
  });

  it('does not refetch and reopen after a suggestion is picked', async () => {
    mockSearchLocations.mockResolvedValue([
      {
        id: '1',
        place: {
          filterQuery: 'Chicago, IL',
          label: 'Chicago, IL',
          city: 'Chicago',
          region: 'Illinois',
          country: 'United States',
          latitude: 41.88,
          longitude: -87.63,
        },
        detail: 'Illinois, United States',
      },
    ]);

    const onSelectPlace = vi.fn();
    const { rerender } = render(
      <LocationAutocomplete value="Chi" onChange={vi.fn()} onSelectPlace={onSelectPlace} />,
    );
    fireEvent.focus(screen.getByRole('combobox', { name: 'Filter by location' }));

    const option = await screen.findByRole('option', { name: /Chicago, IL/i });
    fireEvent.mouseDown(within(option).getByRole('button'));
    expect(onSelectPlace).toHaveBeenCalled();
    mockSearchLocations.mockClear();

    // The caller echoes the picked place's filterQuery back into `value` —
    // the debounced fetch must not fire again and pop the list back open.
    rerender(
      <LocationAutocomplete value="Chicago, IL" onChange={vi.fn()} onSelectPlace={onSelectPlace} />,
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(mockSearchLocations).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).toBeNull();

    // Editing past the picked value re-enables suggestions.
    rerender(
      <LocationAutocomplete
        value="Chicago, ILX"
        onChange={vi.fn()}
        onSelectPlace={onSelectPlace}
      />,
    );
    await waitFor(() =>
      expect(mockSearchLocations).toHaveBeenCalledWith('Chicago, ILX', expect.anything()),
    );
  });

  it('does not fetch or open for a restored value until the field is focused', async () => {
    mockSearchLocations.mockResolvedValue([
      {
        id: '1',
        place: {
          filterQuery: 'Austin, TX',
          label: 'Austin, TX',
          city: 'Austin',
          region: 'Texas',
          country: 'United States',
        },
        detail: '',
      },
    ]);
    render(<LocationAutocomplete value="Austin, TX" onChange={vi.fn()} onSelectPlace={vi.fn()} />);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(mockSearchLocations).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).toBeNull();

    fireEvent.focus(screen.getByRole('combobox', { name: 'Filter by location' }));
    await screen.findByRole('option', { name: /Austin, TX/i });
  });

  it('closes the list when focus leaves the field, without trapping Tab in its options', async () => {
    mockSearchLocations.mockResolvedValue([
      {
        id: '1',
        place: {
          filterQuery: 'Chicago, IL',
          label: 'Chicago, IL',
          city: 'Chicago',
          region: 'Illinois',
          country: 'United States',
          latitude: 41.88,
          longitude: -87.63,
        },
        detail: 'Illinois, United States',
      },
    ]);
    render(<LocationAutocomplete value="Chi" onChange={vi.fn()} onSelectPlace={vi.fn()} />);
    const input = screen.getByRole('combobox', { name: 'Filter by location' });
    fireEvent.focus(input);
    const option = await screen.findByRole('option', { name: /Chicago, IL/i });
    expect(within(option).getByRole('button').tabIndex).toBe(-1);

    fireEvent.blur(input);
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
