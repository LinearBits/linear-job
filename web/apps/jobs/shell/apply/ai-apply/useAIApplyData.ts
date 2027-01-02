import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { notifyCreditsChanged } from '@jobs/shell/hub/shared/creditsSignal';
import {
  getAIApplyActive,
  getAIApplyActivity,
  getAIApplyHistory,
  getAIApplyOverview,
  getAIApplyRun,
  type AIApplyOverview,
  type AIApplyRun,
} from './aiApplyApi';
import { errorText } from './aiApplyHelpers';
import { activeWindowIsExact, compareOpenRuns, mergeActiveChanges } from './aiApplyQueueOrder';
import { refreshSearchedRuns } from './useActivitySearch';
import { IDLE_POLL_MS } from './AIApplySubpanels';
import { subscribeApplicationEvents } from '@jobs/shell/pipeline/applications/applicationEvents';

const LIVE_RUN_BATCH_MS = 250;

export const ACTIVE_POLL_MS = 8000;
const EXPANDED_ACTIVE_POLL_MS = 45000;
/** Coming back to the tab sooner than this only re-reads the runs, not the whole overview. */
const OVERVIEW_MIN_AGE_MS = 60_000;
export const ACTIVE_PAGE_SIZE = 50;
export const MAX_VISIBLE_ACTIVE = 5000;
/** Staff and unlimited plans report a sentinel balance far above any monthly grant. */
const UNLIMITED_CREDITS = 100000;
/** The runner strip's Pause / Resume button, focused from the deck's paused pill. */
export const ENGINE_TOGGLE_ID = 'ai-apply-engine-toggle';

export type AIApplyTab = 'apply' | 'activity' | 'setup';

function parseTab(value: string | null): AIApplyTab | null {
  switch (value) {
    case 'apply':
    case 'deck':
      return 'apply';
    case 'activity':
      return 'activity';
    case 'setup':
      return 'setup';
    default:
      return null;
  }
}

/** `?view=` names the tab; `deck` opens Apply on the match deck. */
export function tabFromUrl(view: string | null): AIApplyTab {
  return parseTab(view) ?? 'apply';
}

/** Manages overview loading, polling, incremental active-queue expansion, and activity history. */
export function useAIApplyData(tab: AIApplyTab, linkedRunId?: string | null) {
  const runtime = useAppRuntime();
  const { queryClient } = runtime;
  const [overview, setOverview] = useState<AIApplyOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);
  const [liveError, setLiveError] = useState(false);
  const [olderRuns, setOlderRuns] = useState<AIApplyRun[]>([]);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [historyExhausted, setHistoryExhausted] = useState(false);
  const [activeLimit, setActiveLimit] = useState(100);
  const [expandedActive, setExpandedActive] = useState<AIApplyRun[]>([]);
  const [activeBusy, setActiveBusy] = useState(false);
  const [activeError, setActiveError] = useState('');

  const activityPending = useRef(false);
  const fullPending = useRef(false);
  const historyPending = useRef(false);
  const activePending = useRef(false);
  const activeRequestedLimit = useRef(100);
  const queuedActiveRefreshLimit = useRef(0);
  const lastExpandedSyncAt = useRef(0);
  const historyVersion = useRef(0);
  const historyCursor = useRef<{ at: string; id: string } | null | undefined>(undefined);
  const previousCompletedTotal = useRef<number | null>(null);
  const requestVersion = useRef(0);
  const overviewReadAt = useRef(0);
  const overviewRef = useRef<AIApplyOverview | null>(null);
  overviewRef.current = overview;
  // The expanded queue's last server cursor and the window it covers.
  const activeCursorRef = useRef<{ cursor: string; limit: number } | null>(null);
  const expandedActiveRef = useRef(expandedActive);
  expandedActiveRef.current = expandedActive;

  const overviewQuery = useQuery<AIApplyOverview>(
    {
      queryKey: ['jobs', 'ai-apply', 'overview'],
      staleTime: 0,
      queryFn: async ({ signal }) => {
        const version = ++requestVersion.current;
        fullPending.current = true;
        try {
          const next = await getAIApplyOverview(signal);
          if (signal.aborted || version !== requestVersion.current) return next;
          const previousBalance = overviewRef.current?.credits.balance;
          setOverview(next);
          overviewReadAt.current = Date.now();
          setError(null);
          setLiveError(false);
          setLastSyncAt(Date.now());
          if (previousBalance !== undefined && previousBalance !== next.credits.balance) {
            notifyCreditsChanged();
          }
          return next;
        } catch (err) {
          if (!signal.aborted && version === requestVersion.current) {
            overviewReadAt.current = 0;
            setError(errorText(err, 'Could not load AI Apply'));
            setLiveError(true);
          }
          throw err;
        } finally {
          if (version === requestVersion.current) fullPending.current = false;
        }
      },
    },
    queryClient,
  );
  const { refetch: refetchOverview } = overviewQuery;

  const load = useCallback(
    async (_signal?: AbortSignal) => {
      await refetchOverview();
    },
    [refetchOverview],
  );

  /**
   * Reads the expanded open queue. `incremental` asks only for runs changed
   * since the last read's server cursor and merges them into the kept list; a
   * refused cursor, an error, or a window the changes cannot fill falls back to a full read.
   */
  const refreshExpandedActive = useCallback(async (limit: number, incremental = false) => {
    activeRequestedLimit.current = Math.max(activeRequestedLimit.current, limit);
    if (activePending.current) {
      queuedActiveRefreshLimit.current = Math.max(queuedActiveRefreshLimit.current, limit);
      return;
    }
    activePending.current = true;
    setActiveBusy(true);
    try {
      let nextLimit = limit;
      let changesOnly = incremental;
      while (nextLimit > 0) {
        queuedActiveRefreshLimit.current = 0;
        try {
          const known = activeCursorRef.current;
          let runs: AIApplyRun[] | null = null;
          let cursor: string | undefined;
          if (changesOnly && known && known.limit === nextLimit) {
            const delta = await getAIApplyActive(nextLimit, known.cursor).catch(() => null);
            if (delta?.incremental) {
              const previous = expandedActiveRef.current;
              const merged = mergeActiveChanges(previous, delta.runs, nextLimit);
              if (
                delta.activeTotal === undefined ||
                activeWindowIsExact(previous, merged, nextLimit, delta.activeTotal)
              ) {
                runs = merged;
                cursor = delta.cursor;
              }
            }
          }
          if (!runs) {
            const page = await getAIApplyActive(nextLimit);
            runs = page.runs;
            cursor = page.cursor;
          }
          // The next merge in this loop may run before React renders this one.
          expandedActiveRef.current = runs;
          setExpandedActive(runs);
          activeCursorRef.current = cursor ? { cursor, limit: nextLimit } : null;
          setActiveLimit(nextLimit);
          setActiveError('');
          lastExpandedSyncAt.current = Date.now();
        } catch {
          activeCursorRef.current = null;
          setActiveError('Older queued applications could not be loaded. Try again.');
          lastExpandedSyncAt.current = Date.now();
        }
        nextLimit = queuedActiveRefreshLimit.current
          ? Math.max(nextLimit, queuedActiveRefreshLimit.current)
          : 0;
        // A follow-up at the same window only needs the changes; a larger one reads in full.
        changesOnly = true;
      }
    } finally {
      activePending.current = false;
      setActiveBusy(false);
    }
  }, []);

  const loadActivity = useCallback(async () => {
    if (activityPending.current || fullPending.current) return;
    activityPending.current = true;
    const version = requestVersion.current;
    try {
      const next = await getAIApplyActivity();
      if (version !== requestVersion.current) return;
      const previousCounts = overviewRef.current?.counts;
      const submittedBefore = previousCounts?.submitted ?? 0;
      const activeBefore =
        (previousCounts?.queued ?? 0) +
        (previousCounts?.running ?? 0) +
        (previousCounts?.needs_user ?? 0);
      const activeAfter =
        (next.counts.queued ?? 0) + (next.counts.running ?? 0) + (next.counts.needs_user ?? 0);
      const completedBefore =
        submittedBefore + (previousCounts?.failed ?? 0) + (previousCounts?.canceled ?? 0);
      const completedAfter =
        (next.counts.submitted ?? 0) + (next.counts.failed ?? 0) + (next.counts.canceled ?? 0);
      setOverview((prev) => (prev ? { ...prev, runs: next.runs, counts: next.counts } : prev));
      setLastSyncAt(Date.now());
      setLiveError(false);
      if ((next.counts.submitted ?? 0) > submittedBefore) void load();
      const expandedLimit = Math.max(activeLimit, activeRequestedLimit.current);
      if (
        expandedLimit > 100 &&
        (activeBefore !== activeAfter ||
          completedBefore !== completedAfter ||
          Date.now() - lastExpandedSyncAt.current >= EXPANDED_ACTIVE_POLL_MS)
      ) {
        void refreshExpandedActive(expandedLimit, true);
      }
    } catch {
      if (version === requestVersion.current) setLiveError(true);
    } finally {
      activityPending.current = false;
    }
  }, [activeLimit, load, refreshExpandedActive]);

  useEffect(() => {
    if (tab === 'setup' && overviewRef.current) void load();
  }, [load, tab]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - overviewReadAt.current < OVERVIEW_MIN_AGE_MS) void loadActivity();
      else void load();
      if (activeLimit > 100) void refreshExpandedActive(activeLimit, true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [activeLimit, load, loadActivity, refreshExpandedActive]);

  const hasOverview = overview !== null;
  const active = (overview?.counts.running ?? 0) + (overview?.counts.queued ?? 0) > 0;

  // Runs move live: the server announces every AI Apply status change (batched).
  useEffect(() => {
    if (!hasOverview) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stop = subscribeApplicationEvents((message) => {
      if (message.kind === 'resync') return void load();
      if (message.change.source !== 'ai-apply' || timer) return;
      timer = setTimeout(() => {
        timer = null;
        void loadActivity();
        refreshSearchedRuns(queryClient);
      }, LIVE_RUN_BATCH_MS);
    }, runtime);
    return () => {
      stop();
      if (timer) clearTimeout(timer);
    };
  }, [hasOverview, load, loadActivity, queryClient, runtime]);
  const needsAttention = (overview?.counts.needs_user ?? 0) > 0;

  const linkedRun = useQuery(
    {
      queryKey: ['jobs', 'ai-apply', 'linked-run', linkedRunId],
      enabled: Boolean(
        overview &&
        linkedRunId &&
        ![...overview.runs, ...olderRuns, ...expandedActive].some((run) => run.id === linkedRunId),
      ),
      queryFn: ({ signal }) => getAIApplyRun(linkedRunId!, signal),
      retry: false,
      staleTime: 0,
      gcTime: 0,
    },
    queryClient,
  );
  const activityRuns = useMemo(() => {
    const byId = new Map([...olderRuns, ...expandedActive].map((run) => [run.id, run]));
    if (linkedRun.data && linkedRun.data.id === linkedRunId && !byId.has(linkedRun.data.id)) {
      byId.set(linkedRun.data.id, linkedRun.data);
    }
    for (const run of overview?.runs ?? []) byId.set(run.id, run);
    return [...byId.values()];
  }, [expandedActive, olderRuns, overview?.runs, linkedRun.data, linkedRunId]);

  const activeRuns = useMemo(
    () =>
      activityRuns
        .filter((run) => ['queued', 'running', 'needs_user'].includes(run.status))
        .sort(compareOpenRuns),
    [activityRuns],
  );
  // The runner strip follows the live run only.
  const cockpitRun = activeRuns.find((run) => run.status === 'running') ?? null;

  const activeTotal =
    (overview?.counts.queued ?? 0) +
    (overview?.counts.running ?? 0) +
    (overview?.counts.needs_user ?? 0);
  const queueCapacity: number | 'Unlimited' | 'Unavailable' =
    overview?.credits.balance == null
      ? 'Unavailable'
      : overview.credits.balance >= UNLIMITED_CREDITS
        ? 'Unlimited'
        : Math.max(0, overview.credits.balance);
  const completedTotal =
    (overview?.counts.submitted ?? 0) +
    (overview?.counts.failed ?? 0) +
    (overview?.counts.canceled ?? 0);

  useEffect(() => {
    if (!overview) return;
    const previous = previousCompletedTotal.current;
    previousCompletedTotal.current = completedTotal;
    if (previous === null || previous === completedTotal) return;
    historyVersion.current += 1;
    // A completion outside the live window may precede every visible run.
    historyCursor.current = null;
    setOlderRuns([]);
    setHistoryExhausted(false);
    setHistoryError('');
  }, [completedTotal, overview]);

  // A run opened by link or from a search can be far older than the loaded list,
  // so it is neither counted as loaded history nor used as its cursor.
  const { completedLoaded, oldestLive } = useMemo(() => {
    const completed = new Set<string>();
    let oldestLive: AIApplyRun | undefined;
    for (const run of overview?.runs ?? []) {
      if (!['submitted', 'failed', 'canceled'].includes(run.status)) continue;
      completed.add(run.id);
      oldestLive = run;
    }
    for (const run of olderRuns) completed.add(run.id);
    return { completedLoaded: completed.size, oldestLive };
  }, [olderRuns, overview?.runs]);

  const loadHistory = useCallback(async () => {
    if (historyPending.current) return;
    historyPending.current = true;
    const version = historyVersion.current;
    setHistoryBusy(true);
    setHistoryError('');
    const cursor = historyCursor.current;
    try {
      const before =
        cursor === undefined && oldestLive
          ? { at: oldestLive.finishedAt || oldestLive.queuedAt, id: oldestLive.id }
          : (cursor ?? undefined);
      const page = await getAIApplyHistory(before);
      if (version !== historyVersion.current) return;
      const last = page.runs.at(-1);
      if (last) historyCursor.current = { at: last.finishedAt || last.queuedAt, id: last.id };
      setOlderRuns((previous) => [...previous, ...page.runs]);
      setHistoryExhausted(!page.hasMore || !last);
    } catch {
      if (version === historyVersion.current) {
        setHistoryError('Older activity could not be loaded. Try again.');
      }
    } finally {
      historyPending.current = false;
      setHistoryBusy(false);
    }
  }, [oldestLive]);

  useEffect(() => {
    if (!hasOverview || tab === 'setup') return;
    const timer = window.setInterval(
      () => {
        if (document.visibilityState === 'visible') void loadActivity();
      },
      active ? ACTIVE_POLL_MS : IDLE_POLL_MS,
    );
    return () => window.clearInterval(timer);
  }, [hasOverview, active, tab, loadActivity]);

  return {
    overview,
    setOverview,
    error,
    lastSyncAt,
    liveError,
    historyBusy,
    historyError,
    linkedRunError: linkedRun.isError && !activityRuns.some((run) => run.id === linkedRunId),
    retryLinkedRun: linkedRun.refetch,
    historyExhausted,
    activeLimit,
    activeBusy,
    activeError,
    activeRequestedLimit,
    load,
    refreshExpandedActive,
    loadActivity,
    loadHistory,
    active,
    needsAttention,
    activityRuns,
    activeRuns,
    cockpitRun,
    activeTotal,
    queueCapacity,
    completedTotal,
    completedLoaded,
  };
}
