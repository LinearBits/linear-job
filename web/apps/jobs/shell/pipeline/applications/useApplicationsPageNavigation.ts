import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import type { SetURLSearchParams } from 'react-router-dom';
import { useToast } from '@linearbits/shared/ui/toast';
import { anyJobsPopoverOpen } from '@jobs/shell/hub/job-search/FilterDropdown';
import {
  getApplication,
  listFollowUps,
  type Application,
  type ApplicationCounts,
  type FollowUp,
} from '@jobs/shell/jobs/data/jobsApi';
import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import {
  activeApplicationCount,
  inHistory,
  withoutHistory,
  PIPELINE_STAGES,
  stageOf,
  type PipelineStageId,
} from '@jobs/shell/hub/applications/pipelineMeta';
import { isTypingTarget } from '@jobs/lib/dom/typingTarget';
import {
  filterPipelineRows,
  pipelinePage,
  pipelinePageSize,
  PIPELINE_FILTER_PARAMS,
} from './pipelineView';
import { stageCounts } from './PipelineBoard';
import { sortApplications, type TableSort } from './PipelineTable';
import { matchesApplication } from './applicationText';
import { isPlainKey, openModalCount } from './trackerKeys';
import { isStaleApplication, needsFollowUp, nextInterviewByApplication } from './trackerSignals';
import type { SnoozedEntry, TrackerSignal } from './TrackerSignalsMenu';
import type { ApplicationMailIndex } from './useApplicationMail';
import type { PipelineApplications } from './pipelineTypes';

/** "9 active · 2 sent this week": the board's headline in one line (Closed has its own pill). */
export function pipelineSummary(
  rows: readonly Application[],
  counts: ApplicationCounts | undefined,
  snoozed: number,
): string {
  const active = activeApplicationCount(rows, counts);
  const parts = [`${active} active`];
  if (counts && (counts.appliedLast7 ?? 0) > 0) parts.push(`${counts.appliedLast7} sent this week`);
  if (snoozed > 0) parts.push(`${snoozed} snoozed`);
  return parts.join(' · ');
}

/** The server aggregate less the loaded rows that are snoozed, so stage totals match the board. */
export function countsWithout(
  counts: ApplicationCounts | undefined,
  hidden: readonly Application[],
): ApplicationCounts | undefined {
  if (!counts || hidden.length === 0) return counts;
  const next = { ...counts };
  const history = { ...counts.history };
  for (const app of hidden) {
    next[app.status] = Math.max(0, (next[app.status] ?? 0) - 1);
    if (inHistory(app) && history[app.status]) history[app.status] -= 1;
    next.total = Math.max(0, next.total - 1);
  }
  return { ...next, history };
}

const EMPTY_FOLLOW_UPS: FollowUp[] = [];

/** Contact follow-ups that are due now (signed in, not while impersonating). */
export function useDueFollowUps(enabled: boolean): FollowUp[] {
  const runtime = useAppRuntime();
  const query = useQuery(
    {
      queryKey: ['jobs', 'due-follow-ups'],
      queryFn: async () => {
        const list = await listFollowUps(undefined, { requireFresh: true });
        return [...list].sort((a, b) => a.followUpAt.localeCompare(b.followUpAt));
      },
      enabled,
      staleTime: 0,
    },
    runtime.queryClient,
  );
  return enabled ? (query.data ?? EMPTY_FOLLOW_UPS) : EMPTY_FOLLOW_UPS;
}

/** A link can name an application past the page the board loaded; fetch it. */
export function useLinkedApplicationEffect({
  selectedId,
  listed,
  signedIn,
  loading,
  removedIdsRef,
  onDropAppParam,
  setLinked,
}: {
  selectedId: string | null;
  listed: Application | null;
  signedIn: boolean;
  loading: boolean;
  removedIdsRef?: { readonly current: ReadonlySet<string> };
  onDropAppParam: () => void;
  setLinked: (app: Application | null) => void;
}) {
  const runtime = useAppRuntime();
  const { push } = useToast();
  const dropAppParam = useRef(onDropAppParam);
  dropAppParam.current = onDropAppParam;
  const handledKeyRef = useRef<string | null>(null);

  const removed = Boolean(selectedId && removedIdsRef?.current.has(selectedId));
  const shouldFetch = Boolean(selectedId && !listed && signedIn && !loading && !removed);
  const query = useQuery(
    {
      queryKey: ['jobs', 'linked-application', selectedId],
      queryFn: () => getApplication(selectedId!),
      enabled: shouldFetch,
      staleTime: 0,
    },
    runtime.queryClient,
  );

  useEffect(() => {
    if (!selectedId || listed || !signedIn) {
      handledKeyRef.current = null;
      setLinked(null);
      return;
    }
    if (removed) {
      handledKeyRef.current = null;
      setLinked(null);
      dropAppParam.current();
      return;
    }
    if (loading || query.isFetching) return;
    if (query.isSuccess) {
      if (query.data) {
        setLinked(query.data);
        return;
      }
      const key = `missing:${selectedId}`;
      if (handledKeyRef.current !== key) {
        handledKeyRef.current = key;
        if (!removedIdsRef?.current.has(selectedId)) {
          push('That application is no longer on your tracker.', 'info');
        }
        dropAppParam.current();
      }
      return;
    }
    if (query.isError) {
      const key = `error:${selectedId}`;
      if (handledKeyRef.current !== key) {
        handledKeyRef.current = key;
        push('That application could not be opened. Try again.', 'bad');
      }
    }
  }, [
    selectedId,
    listed,
    signedIn,
    loading,
    removed,
    removedIdsRef,
    query.data,
    query.isError,
    query.isFetching,
    query.isSuccess,
    push,
    setLinked,
  ]);
}

/** Derived snooze partitions, signal sets, filtered/sorted rows, and pagination state. */
export function useApplicationsViewModel({
  pipeline,
  interviewEvents,
  applicationMail,
  snoozed,
  searchParams,
  query,
  stageFilter,
  signal,
  tableSort,
  pipelineView,
  selectedIds,
}: {
  pipeline: PipelineApplications;
  interviewEvents: readonly InterviewEvent[];
  applicationMail: ApplicationMailIndex;
  snoozed: ReadonlyMap<string, string>;
  searchParams: URLSearchParams;
  query: string;
  stageFilter: PipelineStageId | 'all';
  signal: TrackerSignal | null;
  tableSort: TableSort;
  pipelineView: 'table' | 'board';
  selectedIds: ReadonlySet<string>;
}) {
  const nextInterviews = useMemo(
    () => nextInterviewByApplication(interviewEvents),
    [interviewEvents],
  );
  // Snoozed roles sit out of the board, its counts and its signals until they wake.
  const { awake, asleep } = useMemo(() => {
    const awakeRows: Application[] = [];
    const asleepRows: Application[] = [];
    for (const row of pipeline.applications) {
      (snoozed.has(row.id) ? asleepRows : awakeRows).push(row);
    }
    return { awake: awakeRows, asleep: asleepRows };
  }, [pipeline.applications, snoozed]);
  const loadedIds = useMemo(
    () => new Set(pipeline.applications.map((row) => row.id)),
    [pipeline.applications],
  );
  const allCounts = useMemo(
    () => countsWithout(pipeline.counts, asleep),
    [pipeline.counts, asleep],
  );
  const snoozedEntries = useMemo<SnoozedEntry[]>(
    () =>
      [...snoozed]
        .map(([id, until]) => ({
          id,
          until,
          app: pipeline.applications.find((row) => row.id === id) ?? null,
        }))
        .sort((a, b) => a.until.localeCompare(b.until)),
    [snoozed, pipeline.applications],
  );
  // A role with an interview booked has had its reply; it is neither stale nor owed a nudge.
  const signalIds = useMemo(() => {
    const quiet = awake.filter((row) => !inHistory(row) && !nextInterviews.has(row.id));
    return {
      'follow-up': new Set(quiet.filter((row) => needsFollowUp(row)).map((row) => row.id)),
      stale: new Set(quiet.filter((row) => isStaleApplication(row)).map((row) => row.id)),
    } satisfies Record<TrackerSignal, Set<string>>;
  }, [awake, nextInterviews]);

  // A signal pill counts the whole tracker, so it replaces the stage filter
  // rather than narrowing it (a Saved filter plus "Needs follow-up" was empty) —
  // also when Back restores a `?stage=` while a signal is on.
  const activeStage: PipelineStageId | 'all' = signal ? 'all' : stageFilter;
  const showHistory =
    searchParams.get('history') === '1' ||
    activeStage === 'closed' ||
    ['rejected', 'withdrawn', 'no_response'].includes(searchParams.get('outcome') ?? '');
  const current = useMemo(() => awake.filter((app) => !inHistory(app)), [awake]);
  const currentCounts = allCounts && withoutHistory(allCounts);
  const historyCount =
    currentCounts && allCounts
      ? allCounts.total - currentCounts.total
      : awake.length - current.length;
  const awakeCounts = showHistory ? allCounts : currentCounts;
  const scoped = showHistory ? awake : current;
  const baseVisible = useMemo(
    () =>
      scoped.filter((row) => {
        if (query && !matchesApplication(row, query)) return false;
        if (activeStage !== 'all' && stageOf(row.status).id !== activeStage) return false;
        if (signal && !signalIds[signal].has(row.id)) return false;
        return true;
      }),
    [scoped, query, activeStage, signal, signalIds],
  );
  const visible = useMemo(
    () => filterPipelineRows(baseVisible, searchParams, applicationMail),
    [baseVisible, searchParams, applicationMail],
  );
  const extraFiltering = PIPELINE_FILTER_PARAMS.some((key) => searchParams.has(key));
  const pageSize = pipelinePageSize(searchParams.get('size'));
  const requestedPage = pipelinePage(searchParams.get('page'));
  const needsFullList =
    Boolean(query) ||
    activeStage !== 'all' ||
    signal !== null ||
    extraFiltering ||
    tableSort.key !== 'updated' ||
    tableSort.dir !== 'desc' ||
    pipelineView === 'board';
  const pageTotal = needsFullList
    ? visible.length
    : Math.max(visible.length, pipeline.total - asleep.length - (showHistory ? 0 : historyCount));
  const pageCount = Math.max(1, Math.ceil(pageTotal / pageSize));
  const currentPage = pipeline.hasMore ? requestedPage : Math.min(requestedPage, pageCount);
  const loadMoreApps = pipeline.loadMore;
  const shouldLoadMore =
    pipeline.hasMore &&
    !pipeline.loading &&
    !pipeline.loadingMore &&
    !pipeline.error &&
    (needsFullList || Math.min(pageTotal, requestedPage * pageSize) > visible.length);
  useEffect(() => {
    if (shouldLoadMore) loadMoreApps();
  }, [shouldLoadMore, loadMoreApps]);

  const ordered = useMemo(
    () =>
      pipelineView === 'table'
        ? sortApplications(visible, tableSort)
        : PIPELINE_STAGES.flatMap((stage) =>
            visible.filter((row) => stageOf(row.status).id === stage.id),
          ),
    [visible, tableSort, pipelineView],
  );
  const pageRows = useMemo(
    () => ordered.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [ordered, currentPage, pageSize],
  );
  const stageTotals = stageCounts(scoped, awakeCounts);
  stageTotals.closed = stageCounts(awake, allCounts).closed;
  const selectedVisible = useMemo(
    () => (pipelineView === 'table' ? pageRows : visible).filter((app) => selectedIds.has(app.id)),
    [visible, pageRows, pipelineView, selectedIds],
  );

  return {
    nextInterviews,
    awake,
    loadedIds,
    awakeCounts,
    snoozedEntries,
    activeStage,
    visible,
    extraFiltering,
    pageSize,
    pageTotal,
    pageCount,
    currentPage,
    showHistory,
    historyCount,
    ordered,
    pageRows,
    stageTotals,
    staleCount: signalIds.stale.size,
    followUpCount: signalIds['follow-up'].size,
    selectedVisible,
  };
}

/**
 * Prev/next walks the order the list had when the detail opened: editing the
 * open card bumps its updatedAt (re-sorting it) or can drop it from a filter.
 */
export function useApplicationsNavSnapshot({
  selectedId,
  ordered,
  applications,
  setSearchParams,
  locationState,
}: {
  selectedId: string | null;
  ordered: readonly Application[];
  applications: readonly Application[];
  setSearchParams: SetURLSearchParams;
  locationState: unknown;
}) {
  const [navSnapshot, setNavSnapshot] = useState<{ anchor: string; ids: string[] } | null>(null);
  if (!selectedId) {
    if (navSnapshot) setNavSnapshot(null);
  } else if (
    !navSnapshot ||
    (navSnapshot.ids.length === 0 && ordered.length > 0) ||
    (navSnapshot.anchor !== selectedId && !navSnapshot.ids.includes(selectedId))
  ) {
    setNavSnapshot({ anchor: selectedId, ids: ordered.map((row) => row.id) });
  }
  const navIds = useMemo(() => {
    if (!navSnapshot) return [];
    const present = new Set(applications.map((row) => row.id));
    return navSnapshot.ids.filter((id) => present.has(id));
  }, [navSnapshot, applications]);
  // Stepping between cards replaces the entry, so closing still steps back once.
  const selectedIndex = selectedId ? navIds.indexOf(selectedId) : -1;
  const stepApplication = useCallback(
    (direction: -1 | 1) => {
      const target = navIds[selectedIndex + direction];
      if (selectedIndex < 0 || !target) return;
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.set('app', target);
          return next;
        },
        { replace: true, state: locationState },
      );
    },
    [navIds, selectedIndex, setSearchParams, locationState],
  );

  return { navIds, selectedIndex, stepApplication };
}

export function useApplicationsKeyboardAndFocus({
  selectedId,
  listRef,
  filterRef,
}: {
  selectedId: string | null;
  listRef: React.RefObject<HTMLDivElement | null>;
  filterRef: React.RefObject<HTMLInputElement | null>;
}) {
  // Closing the detail puts focus back on its card or row: a stage move or a
  // j/k step remounted or swapped the element the sheet would have restored.
  const lastOpenId = useRef(selectedId);
  useEffect(() => {
    const closed = lastOpenId.current;
    lastOpenId.current = selectedId;
    if (!closed || selectedId) return;
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      !active.hasAttribute('data-application-id')
    ) {
      return;
    }
    listRef.current
      ?.querySelector<HTMLElement>(`[data-application-id="${CSS.escape(closed)}"]`)
      ?.focus();
  }, [selectedId, listRef]);

  // "/" focuses the filter; j and k walk the cards or rows in the order shown.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isPlainKey(event) || isTypingTarget(event.target) || openModalCount() > 0) return;
      // An open pill popover (More, Insights, Follow-ups) keeps its keys.
      if (anyJobsPopoverOpen()) return;
      if (event.key === '/') {
        if (!filterRef.current) return;
        event.preventDefault();
        filterRef.current.focus();
        return;
      }
      if (event.key !== 'j' && event.key !== 'k') return;
      const items = Array.from(
        listRef.current?.querySelectorAll<HTMLElement>('[data-application-id]') ?? [],
      );
      if (items.length === 0) return;
      event.preventDefault();
      const current = items.findIndex((item) => item === document.activeElement);
      const next =
        current < 0
          ? 0
          : Math.min(items.length - 1, Math.max(0, current + (event.key === 'j' ? 1 : -1)));
      items[next]?.focus();
      items[next]?.scrollIntoView?.({ block: 'nearest' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [filterRef, listRef]);
}
