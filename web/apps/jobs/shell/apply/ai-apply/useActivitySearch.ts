import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  searchAIApplyRuns,
  type AIApplyRun,
  type AIApplyRunOrigin,
  type AIApplyRunStatus,
  type AIApplySearchFilter,
} from './aiApplyApi';

const SEARCH_REFRESH_MS = 45_000;
/** A longer list is a snapshot: re-reading it would drop the pages loaded after the first. */
const MAX_LIVE_RESULTS = 199;
const SEARCH_KEY = ['jobs', 'ai-apply', 'activity-search'] as const;

type ActivitySearchPage = {
  runs: AIApplyRun[];
  hasMore: boolean;
};

type ActivitySearchState = {
  key: string;
  runs: AIApplyRun[];
  hasMore: boolean;
  loading: boolean;
  loadingMore: boolean;
  error: string;
};

/** Re-reads what the overview does not cover after a run changed: searches and an opened old run. */
export function refreshSearchedRuns(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({
    queryKey: SEARCH_KEY,
    predicate: (query) =>
      ((query.state.data as ActivitySearchPage | undefined)?.runs.length ?? 0) <= MAX_LIVE_RESULTS,
  });
  void queryClient.invalidateQueries({ queryKey: ['jobs', 'ai-apply', 'linked-run'] });
}

function appendActivityPage(previous: AIApplyRun[], page: AIApplyRun[]): AIApplyRun[] {
  const byId = new Map(previous.map((run) => [run.id, run]));
  for (const run of page) {
    byId.delete(run.id);
    byId.set(run.id, run);
  }
  return [...byId.values()];
}

type ActivitySearchScope = {
  pageController: AbortController | null;
  pagePending: boolean;
};

const EMPTY_SEARCH: ActivitySearchState = {
  key: '',
  runs: [],
  hasMore: false,
  loading: false,
  loadingMore: false,
  error: '',
};

export function useActivitySearch(
  query: string,
  status: AIApplyRunStatus | 'all',
  origin: AIApplyRunOrigin | 'all',
  newestFirst: boolean,
) {
  const { queryClient } = useAppRuntime();
  const needle = query.trim();
  const active = Boolean(needle || status !== 'all' || origin !== 'all' || !newestFirst);
  const ready = !needle || [...needle].length >= 3;
  const key = JSON.stringify([needle, status, origin, newestFirst]);
  const [debouncedNeedle, setDebouncedNeedle] = useState(needle);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState('');
  const scopeRef = useRef<ActivitySearchScope>({ pageController: null, pagePending: false });

  useEffect(() => {
    scopeRef.current.pageController?.abort();
    scopeRef.current.pageController = null;
    scopeRef.current.pagePending = false;
    setLoadingMore(false);
    setLoadMoreError('');
    if (!active || !ready || !needle) {
      setDebouncedNeedle(needle);
      return;
    }
    const timer = window.setTimeout(() => setDebouncedNeedle(needle), 250);
    return () => {
      window.clearTimeout(timer);
      scopeRef.current.pageController?.abort();
    };
  }, [active, key, needle, ready]);

  const effectiveNeedle = active && ready ? debouncedNeedle : '';
  const debouncing = active && ready && Boolean(needle) && debouncedNeedle !== needle;
  const filter = useMemo<AIApplySearchFilter>(
    () => ({
      query: effectiveNeedle,
      ...(status === 'all' ? {} : { status }),
      ...(origin === 'all' ? {} : { origin }),
      oldestFirst: !newestFirst,
    }),
    [effectiveNeedle, status, origin, newestFirst],
  );
  const queryKey = useMemo(
    () => [...SEARCH_KEY, effectiveNeedle, status, origin, newestFirst] as const,
    [effectiveNeedle, status, origin, newestFirst],
  );

  const searchQuery = useQuery<ActivitySearchPage>(
    {
      queryKey,
      enabled: active && ready && !debouncing,
      staleTime: 0,
      refetchInterval: (q) => {
        const count = q.state.data?.runs.length ?? 0;
        if (count > MAX_LIVE_RESULTS || loadingMore) return false;
        return SEARCH_REFRESH_MS;
      },
      refetchIntervalInBackground: false,
      queryFn: async ({ signal }) => {
        const cached = queryClient.getQueryData<ActivitySearchPage>(queryKey);
        const loadedCount = cached?.runs.length ?? 0;
        const refreshFilter =
          loadedCount > 50 && loadedCount <= MAX_LIVE_RESULTS
            ? { ...filter, limit: loadedCount }
            : filter;
        return searchAIApplyRuns(refreshFilter, signal);
      },
    },
    queryClient,
  );

  const { refetch: refetchSearch } = searchQuery;
  const runsCount = searchQuery.data?.runs.length ?? 0;

  useEffect(() => {
    if (!active || !ready || debouncing || runsCount > MAX_LIVE_RESULTS || loadingMore) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refetchSearch();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [active, ready, debouncing, runsCount, loadingMore, refetchSearch]);

  const runs = !active || !ready || debouncing ? [] : (searchQuery.data?.runs ?? []);
  const hasMore = !active || !ready || debouncing ? false : (searchQuery.data?.hasMore ?? false);
  const loading = active && ready && (debouncing || (searchQuery.isFetching && !loadingMore));
  const error =
    !active || !ready || debouncing
      ? ''
      : loadMoreError || (searchQuery.isError ? 'Activity search could not load. Try again.' : '');

  const state: ActivitySearchState = !active
    ? EMPTY_SEARCH
    : !ready
      ? { ...EMPTY_SEARCH, key }
      : { key, runs, hasMore, loading, loadingMore, error };

  const loadMore = useCallback(async () => {
    const last = runs.at(-1);
    const scope = scopeRef.current;
    if (!active || !ready || debouncing || loading || !hasMore || !last || scope.pagePending)
      return;
    const controller = new AbortController();
    scope.pageController = controller;
    scope.pagePending = true;
    setLoadingMore(true);
    setLoadMoreError('');
    try {
      const page = await searchAIApplyRuns(
        { ...filter, cursor: { at: last.updatedAt, id: last.id } },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      queryClient.setQueryData<ActivitySearchPage>(queryKey, (previous) => ({
        runs: appendActivityPage(previous?.runs ?? [], page.runs),
        hasMore: page.hasMore,
      }));
    } catch {
      if (!controller.signal.aborted) {
        setLoadMoreError('More activity could not load. Try again.');
      }
    } finally {
      if (scope.pageController === controller) scope.pageController = null;
      scope.pagePending = false;
      setLoadingMore(false);
    }
  }, [active, debouncing, filter, hasMore, loading, queryClient, queryKey, ready, runs]);

  return {
    active,
    ready,
    state,
    loadMore,
    refresh: () => {
      setLoadMoreError('');
      void searchQuery.refetch();
    },
  };
}
