import { useCallback, useEffect, useRef, useState } from 'react';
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
  const [savedFilter, setSavedFilter] = useState<Partial<JobsFilterState>>({});
  const [routeNotice, setRouteNotice] = useState<string | null>(null);
  // The id whose load finished (applied, failed or refused). Until then the
  // link must stay in the URL, or the board's own startup writes cancel it.
  const [settledId, setSettledId] = useState<string | null>(null);
  const onUnsubscribedRef = useRef(onUnsubscribed);
  onUnsubscribedRef.current = onUnsubscribed;

  useEffect(() => {
    let cancelled = false;

    if (!active || !savedSearchId) {
      setSavedFilter({});
      setRouteNotice(null);
      return () => {
        cancelled = true;
      };
    }
    if (authLoading) {
      return () => {
        cancelled = true;
      };
    }
    if (isAnonymous) {
      setSettledId(savedSearchId);
      setRouteNotice('Sign in to open this saved search and manage its alerts.');
      return () => {
        cancelled = true;
      };
    }

    setRouteNotice(null);
    void loadSavedSearches()
      .then(async (loaded) => {
        if (cancelled) return;
        setSettledId(savedSearchId);
        if (!loaded.ok) {
          setRouteNotice('Could not load this saved search. Try again.');
          return;
        }
        const saved = loaded.searches.find((search) => search.id === savedSearchId);
        if (!saved) {
          setRouteNotice('This saved search is unavailable or belongs to another account.');
          return;
        }
        setSavedFilter(savedFilterToBoardFilter(saved.filter));
        if (!unsubscribe) {
          setRouteNotice(`Showing results for “${saved.name}”.`);
          return;
        }

        const result = await updateSavedSearch(saved.id, { cadence: 'off', active: false });
        if (cancelled) return;
        setRouteNotice(
          result.ok
            ? `Email alerts for “${saved.name}” are off.`
            : 'Could not turn off this alert. Try again from Saved searches.',
        );
        if (result.ok) onUnsubscribedRef.current();
      })
      .catch(() => {
        if (cancelled) return;
        setSettledId(savedSearchId);
        setRouteNotice('Could not load this saved search. Try again.');
      });

    return () => {
      cancelled = true;
    };
  }, [active, authLoading, isAnonymous, savedSearchId, unsubscribe]);

  const clearRouteNotice = useCallback(() => setRouteNotice(null), []);

  return {
    clearRouteNotice,
    routeNotice,
    savedFilter,
    savedSearchPending: Boolean(active && savedSearchId) && settledId !== savedSearchId,
  };
}
