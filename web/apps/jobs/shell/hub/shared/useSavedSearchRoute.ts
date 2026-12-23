import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { LIVE_READ } from '@jobs/platform/api/liveRead';
import { platformFetchResult } from '@jobs/platform/api/platformClient';
import { updateSavedSearch, type SavedSearch } from '@jobs/shell/jobs/data/jobsApi';
import type { JobsFilterState } from '../job-search/JobsBoard';
import { savedFilterToBoardFilter } from '../job-search/jobSearchRouteState';

/**
 * Saved-search read that keeps the failure. `listSavedSearches` collapses a 401,
 * a 500 or a dropped connection into an empty list, which would blame the user's
 * account for a backend outage.
 */
async function loadSavedSearches(): Promise<
  { ok: true; searches: SavedSearch[] } | { ok: false; error: string }
> {
  const result = await platformFetchResult<{ savedSearches: SavedSearch[] }>(
    '/api/jobs/saved-searches',
    { auth: true },
  );
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, searches: result.data?.savedSearches ?? [] };
}

type RouteLoadOutcome =
  | { kind: 'error' }
  | { kind: 'missing' }
  | { kind: 'ready'; filter: Partial<JobsFilterState>; notice: string }
  | {
      kind: 'unsubscribed';
      filter: Partial<JobsFilterState>;
      notice: string;
      unsubscribed: boolean;
    };

export function useSavedSearchRoute({
  active,
  authLoading,
  isAnonymous,
  savedSearchId,
  unsubscribe,
  onUnsubscribed,
}: {
  active: boolean;
  authLoading: boolean;
  isAnonymous: boolean;
  savedSearchId: string | null;
  unsubscribe: boolean;
  onUnsubscribed: () => void;
}) {
  const { queryClient } = useAppRuntime();
  const [savedFilter, setSavedFilter] = useState<Partial<JobsFilterState>>({});
  const [routeNotice, setRouteNotice] = useState<string | null>(null);
  // The id whose load finished (applied, failed or refused). Until then the
  // link must stay in the URL, or the board's own startup writes cancel it.
  const [settledId, setSettledId] = useState<string | null>(null);
  const onUnsubscribedRef = useRef(onUnsubscribed);
  onUnsubscribedRef.current = onUnsubscribed;
  const notifiedOutcomeRef = useRef<RouteLoadOutcome | null>(null);

  const shouldLoad = active && Boolean(savedSearchId) && !authLoading && !isAnonymous;

  const routeQuery = useQuery<RouteLoadOutcome | null>(
    {
      queryKey: ['jobs', 'saved-search-route', savedSearchId, unsubscribe],
      enabled: shouldLoad,
      queryFn: async ({ signal }) => {
        const loaded = await loadSavedSearches();
        if (signal.aborted) return null;
        if (!loaded.ok) return { kind: 'error' };
        const saved = loaded.searches.find((search) => search.id === savedSearchId);
        if (!saved) return { kind: 'missing' };
        const filter = savedFilterToBoardFilter(saved.filter);
        if (!unsubscribe) {
          return {
            kind: 'ready',
            filter,
            notice: `Showing results for “${saved.name}”.`,
          };
        }
        const result = await updateSavedSearch(saved.id, { cadence: 'off', active: false });
        if (signal.aborted) return null;
        return {
          kind: 'unsubscribed',
          filter,
          unsubscribed: result.ok,
          notice: result.ok
            ? `Email alerts for “${saved.name}” are off.`
            : 'Could not turn off this alert. Try again from Saved searches.',
        };
      },
      ...LIVE_READ,
    },
    queryClient,
  );

  useEffect(() => {
    if (!active || !savedSearchId) {
      setSavedFilter({});
      setRouteNotice(null);
      return;
    }
    if (authLoading) return;
    if (isAnonymous) {
      setSettledId(savedSearchId);
      setRouteNotice('Sign in to open this saved search and manage its alerts.');
      return;
    }
    if (routeQuery.isError) {
      setSettledId(savedSearchId);
      setRouteNotice('Could not load this saved search. Try again.');
      return;
    }
    const outcome = routeQuery.data;
    if (!outcome) {
      setRouteNotice(null);
      return;
    }
    setSettledId(savedSearchId);
    if (outcome.kind === 'error') {
      setRouteNotice('Could not load this saved search. Try again.');
      return;
    }
    if (outcome.kind === 'missing') {
      setRouteNotice('This saved search is unavailable or belongs to another account.');
      return;
    }
    setSavedFilter(outcome.filter);
    setRouteNotice(outcome.notice);
    if (outcome.kind === 'unsubscribed' && outcome.unsubscribed) {
      if (notifiedOutcomeRef.current !== outcome) {
        notifiedOutcomeRef.current = outcome;
        onUnsubscribedRef.current();
      }
    }
  }, [active, authLoading, isAnonymous, routeQuery.data, routeQuery.isError, savedSearchId]);

  const clearRouteNotice = useCallback(() => setRouteNotice(null), []);

  return {
    clearRouteNotice,
    routeNotice,
    savedFilter,
    savedSearchPending: Boolean(active && savedSearchId) && settledId !== savedSearchId,
  };
}
