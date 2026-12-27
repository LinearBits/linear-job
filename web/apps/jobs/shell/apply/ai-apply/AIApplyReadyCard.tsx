import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { Link } from 'react-router-dom';
import { BotIcon, Loader2Icon, RefreshCwIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { listApplicationsStrict } from '@jobs/shell/jobs/data/jobsApi';
import type { Application } from '@jobs/lib/types/jobTypes';
import {
  APPLY_BTN_PRIMARY,
  APPLY_BTN_SOFT,
  APPLY_ICON_BTN,
  APPLY_INPUT,
  ApplyErrorNotice,
} from '../applyUi';
import { autofixAIApplyPreflight } from '@jobs/shell/jobs/data/featuresApi';
import { getAIApplyOpenApplications, type AIApplyRun } from './aiApplyApi';
import { AIApplySavedJobsList } from './AIApplySavedJobsList';

const EXPANDED_ACTIVE_POLL_MS = 45000;

type ReadyFilter = 'all' | 'kit' | 'resume';

/** Saved jobs in the tracker that AI Apply has not sent yet. */
export function AIApplyReadyCard({
  openRuns,
  openRunCount,
  submittedTotal,
  busy,
  enabled,
  searchInputRef,
  onQueue,
  onApplicationsLoaded,
}: {
  openRuns: AIApplyRun[];
  openRunCount: number;
  submittedTotal: number;
  busy: boolean;
  enabled: boolean;
  searchInputRef?: RefObject<HTMLInputElement | null> | undefined;
  onQueue: (applicationIds: string[]) => Promise<{
    queuedRuns: Pick<AIApplyRun, 'id' | 'applicationId'>[];
    staleIds: string[];
  }>;
  onApplicationsLoaded?: ((apps: Application[]) => void) | undefined;
}) {
  const { queryClient } = useAppRuntime();
  const onLoadedRef = useRef(onApplicationsLoaded);
  onLoadedRef.current = onApplicationsLoaded;
  const [apps, setApps] = useState<Application[] | null>(null);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<ReadyFilter>('all');
  const [knownOpen, setKnownOpen] = useState<Map<string, { runId: string; misses: number }>>(
    new Map(),
  );
  const [openLookup, setOpenLookup] = useState<{
    key: string;
    applications: Map<string, string>;
  }>({ key: '', applications: new Map() });
  const [openLookupError, setOpenLookupError] = useState<{ key: string; text: string } | null>(
    null,
  );
  const [openLookupRevision, setOpenLookupRevision] = useState(0);
  const [query, setQuery] = useState('');
  const [listError, setListError] = useState('');
  const requestId = useRef(0);
  const nextOffset = useRef(0);
  const previousSubmittedTotal = useRef(submittedTotal);
  const visibleOpen = openRuns.filter((run) =>
    ['queued', 'running', 'needs_user'].includes(run.status),
  );
  const lookupNeeded = openRunCount > visibleOpen.length || knownOpen.size > 0;
  const lookupKey = `${openRunCount}:${visibleOpen.map((run) => run.id).join(',')}:${openLookupRevision}`;
  const lookupReady = !lookupNeeded || openLookup.key === lookupKey;
  const lookupError = openLookupError?.key === lookupKey ? openLookupError.text : '';

  const [isVisible, setIsVisible] = useState(
    () => typeof document === 'undefined' || document.visibilityState === 'visible',
  );
  const openAppsQuery = useQuery(
    {
      queryKey: ['jobs', 'ai-apply', 'open-applications', lookupKey],
      enabled: lookupNeeded && isVisible,
      staleTime: 0,
      refetchInterval: EXPANDED_ACTIVE_POLL_MS,
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: true,
      queryFn: () => getAIApplyOpenApplications(),
    },
    queryClient,
  );
  const { refetch: refetchOpenApps } = openAppsQuery;

  useEffect(() => {
    if (!lookupNeeded || openAppsQuery.isFetching) return;
    if (openAppsQuery.isError) {
      setOpenLookup((previous) =>
        previous.key === lookupKey ? { ...previous, key: '' } : previous,
      );
      setOpenLookupError({
        key: lookupKey,
        text: 'Could not check older active applications. Retry before sending saved jobs.',
      });
      return;
    }
    if (!openAppsQuery.data) return;
    const applications = openAppsQuery.data;
    setOpenLookup({
      key: lookupKey,
      applications: new Map(applications.map((item) => [item.applicationId, item.runId])),
    });
    setOpenLookupError(null);
    setKnownOpen((previous) => {
      const confirmed = new Set(applications.map((item) => item.applicationId));
      const next = new Map(previous);
      let changed = false;
      for (const [id, entry] of previous) {
        if (confirmed.has(id)) {
          if (entry.misses > 0) {
            next.set(id, { ...entry, misses: 0 });
            changed = true;
          }
        } else if (entry.misses > 0) {
          next.delete(id);
          changed = true;
        } else {
          next.set(id, { ...entry, misses: 1 });
          changed = true;
        }
      }
      return changed ? next : previous;
    });
  }, [
    lookupKey,
    lookupNeeded,
    openAppsQuery.isFetching,
    openAppsQuery.isError,
    openAppsQuery.data,
    openAppsQuery.dataUpdatedAt,
    openAppsQuery.errorUpdatedAt,
  ]);

  useEffect(() => {
    if (!lookupNeeded) return;
    const onVisible = () => {
      const visible = document.visibilityState === 'visible';
      setIsVisible(visible);
      if (visible) void refetchOpenApps();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [lookupNeeded, refetchOpenApps]);

  const runningApps = useMemo(
    () =>
      new Set([
        ...knownOpen.keys(),
        ...(lookupNeeded && lookupReady ? openLookup.applications.keys() : []),
        ...openRuns
          .filter((run) => ['queued', 'running', 'needs_user', 'submitted'].includes(run.status))
          .map((run) => run.applicationId),
      ]),
    [knownOpen, lookupNeeded, lookupReady, openLookup, openRuns],
  );

  useEffect(() => {
    setKnownOpen((previous) => {
      const visible = openRuns.filter((run) => previous.get(run.applicationId)?.runId === run.id);
      if (!visible.length) return previous;
      const next = new Map(previous);
      visible.forEach((run) => next.delete(run.applicationId));
      return next;
    });
  }, [openRuns]);

  const refresh = useCallback(async (search: string) => {
    const id = ++requestId.current;
    setLoadingMore(false);
    try {
      const page = await listApplicationsStrict({
        limit: 100,
        offset: 0,
        status: 'saved',
        ...(search ? { search } : {}),
      });
      if (id !== requestId.current) return;
      nextOffset.current = page.applications.length || page.total;
      setApps(page.applications);
      onLoadedRef.current?.(page.applications);
      setTotal(page.total);
      setListError('');
    } catch {
      if (id !== requestId.current) return;
      setListError('Saved jobs could not be loaded. Try again.');
    }
  }, []);

  const loadMore = useCallback(async () => {
    if (!apps || loadingMore || nextOffset.current >= total) return;
    const id = ++requestId.current;
    const offset = nextOffset.current;
    setLoadingMore(true);
    try {
      const page = await listApplicationsStrict({
        limit: 100,
        offset,
        status: 'saved',
        ...(query.trim() ? { search: query.trim() } : {}),
      });
      if (id !== requestId.current) return;
      nextOffset.current = page.applications.length
        ? offset + page.applications.length
        : page.total;
      const seen = new Set(apps.map((app) => app.id));
      const additions = page.applications.filter((app) => !seen.has(app.id));
      const combined = [...apps, ...additions];
      setApps(combined);
      onLoadedRef.current?.(combined);
      setTotal(page.total);
      setListError('');
    } catch {
      if (id === requestId.current) setListError('More saved jobs could not be loaded. Try again.');
    } finally {
      if (id === requestId.current) setLoadingMore(false);
    }
  }, [apps, loadingMore, query, total]);

  useEffect(() => {
    requestId.current += 1;
    nextOffset.current = 0;
    setApps(null);
    setTotal(0);
    setListError('');
    const timer = window.setTimeout(() => void refresh(query.trim()), query.trim() ? 300 : 0);
    return () => {
      window.clearTimeout(timer);
      requestId.current += 1;
    };
  }, [query, refresh]);

  useEffect(() => {
    if (previousSubmittedTotal.current === submittedTotal) return;
    previousSubmittedTotal.current = submittedTotal;
    void refresh(query.trim());
  }, [query, refresh, submittedTotal]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh(query.trim());
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [query, refresh]);

  const unqueued = useMemo(
    () => (apps ?? []).filter((app) => app.status === 'saved' && !runningApps.has(app.id)),
    [apps, runningApps],
  );
  const ready = useMemo(() => {
    if (filter === 'kit') return unqueued.filter((app) => app.kitReady);
    if (filter === 'resume')
      return unqueued.filter((app) => Boolean(app.resumeId || app.resumeVariantId));
    return unqueued;
  }, [filter, unqueued]);
  const [fixingResumes, setFixingResumes] = useState(false);
  const [fixNotice, setFixNotice] = useState('');
  const [fixFailed, setFixFailed] = useState(false);
  const allSavedLoaded = !query.trim() && apps !== null && apps.length === total;
  const savedIds = new Set(
    (apps ?? []).filter((app) => app.status === 'saved').map((app) => app.id),
  );
  const selectedReady = [...selected].filter(
    (id) => !runningApps.has(id) && (!allSavedLoaded || savedIds.has(id)),
  );
  const missingResumeSelectedIds = selectedReady.filter((id) => {
    const match = (apps ?? []).find((a) => a.id === id);
    return match && !match.resumeId && !match.resumeVariantId;
  });
  const selectable = ready.slice(0, 25);
  const allSelected = selectable.length > 0 && selectable.every((app) => selected.has(app.id));
  const canSelectVisible = selectedReady.length < 25 || allSelected;

  return (
    <section
      id="ai-apply-queue-builder"
      aria-label="Saved jobs ready to send"
      className="flex min-w-0 flex-col gap-2"
    >
      {listError ? (
        <ApplyErrorNotice
          title="Saved jobs unavailable"
          description={listError}
          onRetry={() => void refresh(query.trim())}
        />
      ) : null}
      {lookupError ? (
        <div className="flex flex-wrap items-center gap-2 text-[length:var(--fs-2xs)]">
          <span role="alert" className="min-w-0 flex-1 text-bad">
            {lookupError}
          </span>
          <button
            tabIndex={0}
            type="button"
            className={APPLY_BTN_SOFT}
            onClick={() => setOpenLookupRevision((previous) => previous + 1)}
          >
            Retry check
          </button>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          ref={searchInputRef}
          type="search"
          aria-label="Search saved jobs"
          className={cn(APPLY_INPUT, 'h-8 w-full min-w-0 px-2.5 sm:w-auto sm:min-w-44 sm:flex-1')}
          placeholder="Search saved roles and companies"
          maxLength={120}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {unqueued.length > 0 ? (
          <div className="flex items-center gap-1" role="group" aria-label="Filter saved jobs">
            {(
              [
                ['all', 'All'],
                ['kit', 'Kit ready'],
                ['resume', 'Has résumé'],
              ] as const
            ).map(([id, label]) => (
              <button
                tabIndex={0}
                key={id}
                type="button"
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
                className={cn(
                  'h-7 rounded-md px-2 text-[12px] font-medium transition-colors duration-150',
                  filter === id
                    ? 'bg-[var(--jobs-muted-fill)] text-ink'
                    : 'text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}
        <span className="ml-auto flex items-center gap-1.5">
          <button
            tabIndex={0}
            type="button"
            className={APPLY_ICON_BTN}
            aria-label="Refresh saved jobs"
            title="Refresh"
            onClick={() => void refresh(query.trim())}
          >
            <RefreshCwIcon className="size-3.5" aria-hidden />
          </button>
          <button
            tabIndex={0}
            type="button"
            className={APPLY_BTN_PRIMARY}
            title={enabled ? undefined : 'Sending turns AI Apply on'}
            disabled={
              busy ||
              !lookupReady ||
              apps === null ||
              Boolean(listError) ||
              selectedReady.length === 0
            }
            onClick={() => {
              void onQueue(selectedReady.slice(0, 25)).then(({ queuedRuns, staleIds }) => {
                if (queuedRuns.length) {
                  setKnownOpen((previous) => {
                    const next = new Map(previous);
                    queuedRuns.forEach((run) =>
                      next.set(run.applicationId, { runId: run.id, misses: 0 }),
                    );
                    return next;
                  });
                  setOpenLookupRevision((previous) => previous + 1);
                }
                setSelected((previous) => {
                  const next = new Set(previous);
                  [...queuedRuns.map((run) => run.applicationId), ...staleIds].forEach((id) =>
                    next.delete(id),
                  );
                  return next;
                });
                if (staleIds.length) void refresh(query.trim());
              });
            }}
          >
            {busy ? (
              <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <BotIcon className="h-3.5 w-3.5" aria-hidden />
            )}
            AI Apply{selectedReady.length ? ` (${selectedReady.length})` : ''}
          </button>
        </span>
      </div>
      {selectedReady.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[12px] text-ink2">
          <span role="status">
            {selectedReady.length} selected{query ? ' · search may hide selected roles' : ''}
          </span>
          <div className="flex items-center gap-2">
            {missingResumeSelectedIds.length > 0 ? (
              <button
                tabIndex={fixingResumes || busy ? -1 : 0}
                type="button"
                disabled={fixingResumes || busy}
                className="font-medium text-accent hover:underline disabled:opacity-60"
                onClick={() => {
                  void (async () => {
                    setFixingResumes(true);
                    setFixNotice('');
                    setFixFailed(false);
                    try {
                      const res = await autofixAIApplyPreflight({
                        applicationIds: missingResumeSelectedIds,
                      });
                      if (res.ok && res.data) {
                        setFixNotice(
                          res.data.assignedCount > 0
                            ? `Assigned best résumé to ${res.data.assignedCount} saved job${res.data.assignedCount === 1 ? '' : 's'}.`
                            : 'No résumé uploaded yet to auto-assign.',
                        );
                        await refresh(query.trim());
                      } else {
                        setFixFailed(true);
                        setFixNotice(
                          (!res.ok && res.error) || 'Could not assign résumés. Try again.',
                        );
                      }
                    } catch {
                      setFixFailed(true);
                      setFixNotice('Could not assign résumés. Try again.');
                    } finally {
                      setFixingResumes(false);
                    }
                  })();
                }}
              >
                {fixingResumes
                  ? 'Assigning résumés…'
                  : `Auto-assign résumés (${missingResumeSelectedIds.length})`}
              </button>
            ) : null}
            <button
              tabIndex={0}
              type="button"
              className="font-medium text-ink3 hover:text-ink hover:underline"
              onClick={() => setSelected(new Set())}
            >
              Clear
            </button>
          </div>
        </div>
      ) : null}
      {fixNotice ? (
        <p
          role={fixFailed ? 'alert' : 'status'}
          className={cn('px-1 text-[12px]', fixFailed ? 'text-bad' : 'text-good')}
        >
          {fixNotice}
        </p>
      ) : null}
      {apps === null && listError ? null : apps === null ? (
        <div className="flex h-16 items-center justify-center text-ink3">
          <Loader2Icon className="h-4 w-4 animate-spin" aria-label="Loading saved jobs" />
        </div>
      ) : !lookupReady ? (
        lookupError ? null : (
          <p role="status" className="text-[length:var(--fs-2xs)] text-ink3">
            Checking queued jobs before showing saved roles…
          </p>
        )
      ) : ready.length === 0 ? (
        <p className="text-[length:var(--fs-2xs)] leading-4 text-ink3">
          {query || filter !== 'all' ? (
            'No matching saved jobs.'
          ) : nextOffset.current < total ? (
            'Load more saved jobs to see the rest.'
          ) : (
            <>
              No saved jobs waiting. Save roles from{' '}
              <Link
                to={JOBS_PATHS.search}
                className="jobs-touch-link font-medium text-ink2 hover:underline"
              >
                Find jobs
              </Link>
              .
            </>
          )}
        </p>
      ) : (
        <div className="flex flex-col gap-1">
          <label className="flex items-center gap-2 px-1 text-[length:var(--fs-2xs)] text-ink3">
            <input
              type="checkbox"
              checked={allSelected}
              disabled={!canSelectVisible}
              onChange={(event) => {
                setSelected((previous) => {
                  const next = new Set(previous);
                  if (event.target.checked) {
                    let count = selectedReady.length;
                    for (const app of selectable) {
                      if (count >= 25) break;
                      if (!next.has(app.id)) {
                        next.add(app.id);
                        count += 1;
                      }
                    }
                  } else {
                    selectable.forEach((app) => next.delete(app.id));
                  }
                  return next;
                });
              }}
            />
            Select visible{ready.length > 25 ? ' (first 25)' : ''}
          </label>
          <AIApplySavedJobsList
            apps={ready}
            selected={selected}
            selectedCount={selectedReady.length}
            onToggle={(id, checked) => {
              setSelected((previous) => {
                const next = new Set(previous);
                if (checked) next.add(id);
                else next.delete(id);
                return next;
              });
            }}
          />
        </div>
      )}
      {apps && nextOffset.current < total ? (
        <div className="flex items-center justify-between gap-2 text-[length:var(--fs-2xs)] text-ink3">
          <span>
            Loaded {apps.length} of {total} {query ? 'matching ' : ''}saved jobs
          </span>
          <button
            tabIndex={0}
            type="button"
            className={APPLY_BTN_SOFT}
            disabled={loadingMore || Boolean(listError)}
            onClick={() => void loadMore()}
          >
            {loadingMore ? <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> : null}
            Load more
          </button>
        </div>
      ) : apps && apps.length !== total ? (
        <div className="flex items-center justify-between gap-2 text-[length:var(--fs-2xs)] text-ink3">
          <span>Saved jobs changed while loading. Refresh to catch every role.</span>
          <button
            tabIndex={0}
            type="button"
            className={APPLY_BTN_SOFT}
            onClick={() => void refresh(query.trim())}
          >
            Refresh list
          </button>
        </div>
      ) : null}
    </section>
  );
}
