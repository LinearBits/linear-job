/**
 * @vitest-environment happy-dom
 */
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedSearch } from '@jobs/shell/jobs/data/jobsApi';

const mockPlatformFetchResult = vi.hoisted(() => vi.fn());
const mockUpdateSavedSearch = vi.hoisted(() => vi.fn());

vi.mock('@jobs/platform/api/platformClient', () => ({
  platformFetchResult: mockPlatformFetchResult,
}));

vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({
  updateSavedSearch: mockUpdateSavedSearch,
}));

import { useSavedSearchRoute } from './useSavedSearchRoute';

/** The hook reads the list over the transport, so tests drive it at that level. */
function listOk(searches: SavedSearch[]) {
  return { ok: true as const, status: 200, data: { savedSearches: searches } };
}

const savedSearch: SavedSearch = {
  id: 'saved-1',
  name: 'Remote Go',
  filter: { q: 'go', remote: 'true' },
  matchFloor: 0,
  channels: ['inbox'],
  cadence: 'daily',
  timezone: 'America/Chicago',
  dailyCap: 20,
  cursorAt: '2026-07-01T00:00:00Z',
  active: true,
  hitCount: 0,
  createdAt: '2026-07-01T00:00:00Z',
  updatedAt: '2026-07-01T00:00:00Z',
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

describe('useSavedSearchRoute', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPlatformFetchResult.mockResolvedValue(listOk([savedSearch]));
    mockUpdateSavedSearch.mockResolvedValue({ ok: true, data: savedSearch });
  });

  it('loads a saved search and clears it when the route id is removed', async () => {
    const onUnsubscribed = vi.fn();
    const { result, rerender } = renderHook(
      ({ savedSearchId }) =>
        useSavedSearchRoute({
          active: true,
          authLoading: false,
          isAnonymous: false,
          savedSearchId,
          unsubscribe: false,
          onUnsubscribed,
        }),
      { initialProps: { savedSearchId: 'saved-1' as string | null } },
    );

    await waitFor(() => expect(result.current.savedFilter.query).toBe('go'));
    rerender({ savedSearchId: null });

    await waitFor(() => expect(result.current.savedFilter).toEqual({}));
    expect(result.current.routeNotice).toBeNull();
  });

  it('reports the link as pending until the saved search has loaded', async () => {
    const list = deferred<ReturnType<typeof listOk>>();
    mockPlatformFetchResult.mockReturnValueOnce(list.promise);
    const { result } = renderHook(() =>
      useSavedSearchRoute({
        active: true,
        authLoading: false,
        isAnonymous: false,
        savedSearchId: 'saved-1',
        unsubscribe: false,
        onUnsubscribed: vi.fn(),
      }),
    );

    // The board's startup writes must keep `?savedSearch=` while this is true.
    expect(result.current.savedSearchPending).toBe(true);
    await act(async () => list.resolve(listOk([savedSearch])));
    await waitFor(() => expect(result.current.savedSearchPending).toBe(false));
    expect(result.current.savedFilter.query).toBe('go');
  });

  it('drops a late response after the requested search changes', async () => {
    const first = deferred<ReturnType<typeof listOk>>();
    mockPlatformFetchResult
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(
        listOk([{ ...savedSearch, id: 'saved-2', name: 'Second', filter: { q: 'rust' } }]),
      );
    const { result, rerender } = renderHook(
      ({ savedSearchId }) =>
        useSavedSearchRoute({
          active: true,
          authLoading: false,
          isAnonymous: false,
          savedSearchId,
          unsubscribe: false,
          onUnsubscribed: vi.fn(),
        }),
      { initialProps: { savedSearchId: 'saved-1' } },
    );

    rerender({ savedSearchId: 'saved-2' });
    await waitFor(() => expect(result.current.savedFilter.query).toBe('rust'));
    await act(async () => {
      first.resolve(listOk([savedSearch]));
      await first.promise;
    });
    expect(result.current.savedFilter.query).toBe('rust');
  });

  it('does not request account searches for an anonymous visitor', async () => {
    const { result } = renderHook(() =>
      useSavedSearchRoute({
        active: true,
        authLoading: false,
        isAnonymous: true,
        savedSearchId: 'saved-1',
        unsubscribe: false,
        onUnsubscribed: vi.fn(),
      }),
    );

    await waitFor(() => expect(result.current.routeNotice).toMatch(/Sign in/));
    expect(mockPlatformFetchResult).not.toHaveBeenCalled();
  });

  it('reports a transport failure instead of blaming the account', async () => {
    mockPlatformFetchResult.mockResolvedValue({ ok: false, status: 500, error: 'Request failed' });
    const onUnsubscribed = vi.fn();

    const { result } = renderHook(() =>
      useSavedSearchRoute({
        active: true,
        authLoading: false,
        isAnonymous: false,
        savedSearchId: 'saved-1',
        unsubscribe: true,
        onUnsubscribed,
      }),
    );

    await waitFor(() =>
      expect(result.current.routeNotice).toBe('Could not load this saved search. Try again.'),
    );
    expect(mockUpdateSavedSearch).not.toHaveBeenCalled();
    expect(onUnsubscribed).not.toHaveBeenCalled();
  });

  it('does not clear the saved filter while auth is still loading', async () => {
    const { result, rerender } = renderHook(
      ({ authLoading }) =>
        useSavedSearchRoute({
          active: true,
          authLoading,
          isAnonymous: false,
          savedSearchId: 'saved-1',
          unsubscribe: false,
          onUnsubscribed: vi.fn(),
        }),
      { initialProps: { authLoading: false } },
    );

    await waitFor(() => expect(result.current.savedFilter.query).toBe('go'));
    rerender({ authLoading: true });
    expect(result.current.savedFilter.query).toBe('go');
  });

  it('keeps the prior saved filter while switching to another saved search', async () => {
    const first = deferred<ReturnType<typeof listOk>>();
    mockPlatformFetchResult
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(
        listOk([{ ...savedSearch, id: 'saved-2', name: 'Second', filter: { q: 'rust' } }]),
      );
    const { result, rerender } = renderHook(
      ({ savedSearchId }) =>
        useSavedSearchRoute({
          active: true,
          authLoading: false,
          isAnonymous: false,
          savedSearchId,
          unsubscribe: false,
          onUnsubscribed: vi.fn(),
        }),
      { initialProps: { savedSearchId: 'saved-1' } },
    );

    await act(async () => {
      first.resolve(listOk([savedSearch]));
      await first.promise;
    });
    await waitFor(() => expect(result.current.savedFilter.query).toBe('go'));

    rerender({ savedSearchId: 'saved-2' });
    expect(result.current.savedFilter.query).toBe('go');
    await waitFor(() => expect(result.current.savedFilter.query).toBe('rust'));
  });

  it('turns off alerts and removes the unsubscribe route flag', async () => {
    const onUnsubscribed = vi.fn();
    renderHook(() =>
      useSavedSearchRoute({
        active: true,
        authLoading: false,
        isAnonymous: false,
        savedSearchId: 'saved-1',
        unsubscribe: true,
        onUnsubscribed,
      }),
    );

    await waitFor(() =>
      expect(mockUpdateSavedSearch).toHaveBeenCalledWith('saved-1', {
        cadence: 'off',
        active: false,
      }),
    );
    expect(onUnsubscribed).toHaveBeenCalledTimes(1);
  });
});

it('turns an alert off once, whatever the session does next', async () => {
  vi.clearAllMocks();
  mockPlatformFetchResult.mockResolvedValue(listOk([savedSearch]));
  mockUpdateSavedSearch.mockResolvedValue({ ok: true, data: savedSearch });
  renderHook(() =>
    useSavedSearchRoute({
      active: true,
      authLoading: false,
      isAnonymous: false,
      savedSearchId: 'saved-1',
      unsubscribe: true,
      onUnsubscribed: vi.fn(),
    }),
  );
  await waitFor(() => expect(mockUpdateSavedSearch).toHaveBeenCalledTimes(1));
  await act(async () => currentAppRuntime().refreshAccountState());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  expect(mockUpdateSavedSearch).toHaveBeenCalledTimes(1);
});
