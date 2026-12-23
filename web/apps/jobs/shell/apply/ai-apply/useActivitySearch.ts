import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  searchAIApplyRuns,
  type AIApplyRun,
  type AIApplyRunOrigin,
  type AIApplyRunStatus,
  type AIApplySearchFilter,
} from './aiApplyApi';

const SEARCH_REFRESH_MS = 45_000;

type ActivitySearchState = {
  key: string;
  runs: AIApplyRun[];
  hasMore: boolean;
  loading: boolean;
  loadingMore: boolean;
  error: string;
};

function appendActivityPage(previous: AIApplyRun[], page: AIApplyRun[]): AIApplyRun[] {
  const byId = new Map(previous.map((run) => [run.id, run]));
  for (const run of page) {
    byId.delete(run.id);
    byId.set(run.id, run);
  }
  return [...byId.values()];
}

type ActivitySearchScope = {
  canceled: boolean;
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
  const needle = query.trim();
  const active = Boolean(needle || status !== 'all' || origin !== 'all' || !newestFirst);
  const ready = !needle || [...needle].length >= 3;
  const key = JSON.stringify([needle, status, origin, newestFirst]);
  const filter = useMemo<AIApplySearchFilter>(
    () => ({
      query: needle,
      ...(status === 'all' ? {} : { status }),
      ...(origin === 'all' ? {} : { origin }),
      oldestFirst: !newestFirst,
    }),
    [needle, status, origin, newestFirst],
  );
  const [state, setState] = useState<ActivitySearchState>(EMPTY_SEARCH);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const scopeRef = useRef<ActivitySearchScope | null>(null);
  const loadedRef = useRef({ key: state.key, count: state.runs.length });

  useEffect(() => {
    loadedRef.current = { key: state.key, count: state.runs.length };
  }, [state.key, state.runs.length]);

  useEffect(() => {
    const scope: ActivitySearchScope = {
      canceled: false,
      pageController: null,
      pagePending: false,
    };
    scopeRef.current = scope;
    if (!active) {
      setState(EMPTY_SEARCH);
      return;
    }
    if (!ready) {
      setState({ ...EMPTY_SEARCH, key });
      return;
    }
    const controller = new AbortController();
    setState((current) =>
      current.key === key
        ? { ...current, loading: true, loadingMore: false, error: '' }
        : { ...EMPTY_SEARCH, key, loading: true },
    );
    const timer = window.setTimeout(
      () => {
        const loaded = loadedRef.current;
        const loadedCount = loaded.key === key ? loaded.count : 0;
        const refreshFilter =
          loadedCount > 50 && loadedCount <= 199 ? { ...filter, limit: loadedCount } : filter;
        void searchAIApplyRuns(refreshFilter, controller.signal)
          .then((page) => {
            if (scope.canceled) return;
            setState({
              key,
              runs: page.runs,
              hasMore: page.hasMore,
              loading: false,
              loadingMore: false,
              error: '',
            });
          })
          .catch(() => {
            if (scope.canceled || controller.signal.aborted) return;
            setState((current) =>
              current.key === key && current.runs.length > 0
                ? {
                    ...current,
                    loading: false,
                    loadingMore: false,
                    error: 'Activity search could not load. Try again.',
                  }
                : { ...EMPTY_SEARCH, key, error: 'Activity search could not load. Try again.' },
            );
          });
      },
      needle ? 250 : 0,
    );
    return () => {
      window.clearTimeout(timer);
      scope.canceled = true;
      controller.abort();
      scope.pageController?.abort();
    };
  }, [active, filter, key, needle, ready, refreshVersion]);

  useEffect(() => {
    if (!active || !ready || state.key !== key || state.runs.length > 199 || state.loadingMore)
      return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') setRefreshVersion((version) => version + 1);
    };
    const timer = window.setInterval(onVisible, SEARCH_REFRESH_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, ready, key, state.key, state.runs.length, state.loadingMore]);

  const loadMore = useCallback(async () => {
    const last = state.runs.at(-1);
    const scope = scopeRef.current;
    if (
      !active ||
      state.key !== key ||
      state.loading ||
      !state.hasMore ||
      !last ||
      !scope ||
      scope.canceled ||
      scope.pagePending
    )
      return;
    const controller = new AbortController();
    scope.pageController = controller;
    scope.pagePending = true;
    setState((current) => ({ ...current, loadingMore: true, error: '' }));
    try {
      const page = await searchAIApplyRuns(
        { ...filter, cursor: { at: last.updatedAt, id: last.id } },
        controller.signal,
      );
      if (scope.canceled || controller.signal.aborted) return;
      setState((current) =>
        current.key === key
          ? {
              ...current,
              runs: appendActivityPage(current.runs, page.runs),
              hasMore: page.hasMore,
              loadingMore: false,
            }
          : current,
      );
    } catch {
      if (!scope.canceled && !controller.signal.aborted) {
        setState((current) => ({
          ...current,
          loadingMore: false,
          error: 'More activity could not load. Try again.',
        }));
      }
    } finally {
      if (scope.pageController === controller) scope.pageController = null;
      scope.pagePending = false;
    }
  }, [active, filter, key, state]);

  return {
    active,
    ready,
    state: state.key === key ? state : { ...EMPTY_SEARCH, loading: active },
    loadMore,
    refresh: () => setRefreshVersion((version) => version + 1),
  };
}
