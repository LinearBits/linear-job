import { lazy, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '@/platform/session/authContext';
import { useSavedSearchRoute } from '@jobs/shell/hub/shared/useSavedSearchRoute';
import type { JobsFilterState } from './jobsFilterConstants';
import { jobsFilterToSearchParams, SAVED_SEARCH_ROUTE_KEYS } from './jobSearchRouteState';

const JobSearchPage = lazy(() =>
  import('./JobSearchPage').then((m) => ({ default: m.JobSearchPage })),
);

/** `/search`, with saved-search links (`?savedSearch=`, `?unsubscribe=1`) applied. */
export function JobsSearchRoute() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { loading: authLoading, isAnonymous } = useAuth();

  const handleUnsubscribed = useCallback(() => {
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete('unsubscribe');
        return next;
      },
      { replace: true },
    );
  }, [setSearchParams]);
  const { clearRouteNotice, routeNotice, savedFilter, savedSearchPending } = useSavedSearchRoute({
    active: true,
    authLoading,
    isAnonymous,
    savedSearchId: searchParams.get('savedSearch'),
    unsubscribe: searchParams.get('unsubscribe') === '1',
    onUnsubscribed: handleUnsubscribed,
  });

  const pendingRef = useRef(savedSearchPending);
  pendingRef.current = savedSearchPending;
  const handleJobsFilterChange = useCallback(
    (filter: JobsFilterState) => {
      const pending = pendingRef.current;
      setSearchParams(
        (previous) => {
          const next = jobsFilterToSearchParams(previous, filter);
          // The board's startup writes (defaults, a remembered place) land
          // before the saved search loads; keep its link until it has. A
          // seeker's own edit afterwards leaves the saved search.
          for (const key of SAVED_SEARCH_ROUTE_KEYS) {
            const value = previous.get(key);
            if (pending && value != null) next.set(key, value);
            else next.delete(key);
          }
          return next;
        },
        { replace: true },
      );
      if (!pending) clearRouteNotice();
    },
    [clearRouteNotice, setSearchParams],
  );

  return (
    <JobSearchPage
      initialJobsFilter={savedFilter}
      onJobsFilterChange={handleJobsFilterChange}
      initialJobId={searchParams.get('job')}
      routeNotice={routeNotice}
    />
  );
}
