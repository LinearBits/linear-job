import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { onApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { onCompanionApplicationsChanged } from '@jobs/shell/hub/shared/useCompanionBridge';
import { getFollowUpHistory } from '@jobs/shell/jobs/data/followUpsHistoryApi';

const HISTORY_LIMIT = 150;
const CHANGE_BATCH_MS = 400;

export function useFollowUpHistory(userId: string) {
  const { queryClient } = useAppRuntime();
  const key = useMemo(
    () => ['jobs', 'follow-up-history', userId, HISTORY_LIMIT] as const,
    [userId],
  );
  const query = useQuery(
    {
      queryKey: key,
      queryFn: ({ signal }) => getFollowUpHistory(HISTORY_LIMIT, signal),
      gcTime: 0,
      staleTime: 0,
      retry: false,
      refetchOnWindowFocus: false,
    },
    queryClient,
  );
  const { refetch } = query;
  const [showRefreshState, setShowRefreshState] = useState(true);
  const generation = useRef(0);
  const active = useRef(false);

  const refresh = useCallback(
    async (visible = true) => {
      if (!active.current) return;
      const request = ++generation.current;
      setShowRefreshState(visible);
      // A change event can supersede even the first read, before the cache has data.
      await queryClient.cancelQueries({ queryKey: key, exact: true });
      if (request === generation.current) await refetch();
    },
    [key, queryClient, refetch],
  );

  useEffect(() => {
    active.current = true;
    let timer = 0;
    const refreshSoon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refresh(false), CHANGE_BATCH_MS);
    };
    const onVisibility = () => {
      if (document.visibilityState !== 'hidden') refreshSoon();
    };
    const stopLocal = onApplicationsChanged(refreshSoon);
    const stopCompanion = onCompanionApplicationsChanged(refreshSoon);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active.current = false;
      ++generation.current;
      window.clearTimeout(timer);
      stopLocal();
      stopCompanion();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refresh]);

  const showError = query.isError && (!query.data || showRefreshState);
  return {
    history: query.data,
    loading: query.isPending,
    refreshing: showRefreshState && query.isRefetching,
    error: showError ? query.error.message || 'Could not load follow-ups.' : null,
    refresh,
  };
}
