import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Download, Loader2, RefreshCw } from 'lucide-react';
import { csvCell } from '@linearbits/shared/csv';
import { cn } from '@/lib/utils/cn';
import { APPLY_CARDS, JOBS_PATHS } from '@jobs/jobsPaths';
import { localIsoDate } from '@jobs/lib/format/isoDate';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { APPLY_BTN_SOFT, APPLY_ICON_BTN, APPLY_INPUT } from '../applyUi';
import { AIApplyRunRow } from './AIApplyRunRow';
import {
  needsUserReason,
  searchAIApplyRuns,
  type AIApplyRun,
  type AIApplyRunOrigin,
  type AIApplyRunStatus,
  type AIApplySearchFilter,
} from './aiApplyApi';
import {
  AI_APPLY_OWN_REWRITE,
  STATUS_COPY,
  activeWindowIsExact,
  activityCsv,
  activityFiltersFromUrl,
  mergeActiveChanges,
  sameRunView,
  type ActivityFilterParam,
} from './aiApplyHelpers';
import { triggerDownload } from '@jobs/shell/hub/resume-lab/applicantKitExport';

export { activeWindowIsExact, activityCsv, mergeActiveChanges, sameRunView };

const GROUPS: { id: string; title: string; statuses: AIApplyRunStatus[] }[] = [
  { id: 'needs', title: 'Needs you', statuses: ['needs_user'] },
  { id: 'running', title: 'In progress', statuses: ['running'] },
  { id: 'queued', title: 'Queued', statuses: ['queued'] },
  { id: 'done', title: 'Finished', statuses: ['submitted', 'failed', 'canceled'] },
];

const VIRTUAL_RUN_THRESHOLD = 150;
const SEARCH_REFRESH_MS = 45_000;

type VirtualRunItem =
  | { kind: 'heading'; id: string; title: string; count: number }
  | { kind: 'run'; run: AIApplyRun };

type RunRowUI = { open: boolean; reviewing: boolean; confirmNotSubmitted: boolean };
type StoredRunRowUI = {
  open?: boolean | undefined;
  reviewing?: boolean | undefined;
  confirmNotSubmitted?: boolean | undefined;
  reviewKey?: string | undefined;
};
type RowUIChange = (id: string, reviewKey: string, patch: Partial<RunRowUI>) => void;

function runUIKey(run: AIApplyRun): string {
  return `${run.id}:${run.status}:${run.queuedAt}:${run.attempts}:${run.totalAttempts}`;
}

function rowUIFor(run: AIApplyRun, saved: StoredRunRowUI | undefined): RunRowUI {
  const sameAttempt = saved?.reviewKey === runUIKey(run);
  return {
    open: saved?.open ?? false,
    reviewing: sameAttempt ? (saved?.reviewing ?? false) : false,
    confirmNotSubmitted: sameAttempt ? (saved?.confirmNotSubmitted ?? false) : false,
  };
}

type RunAction = (
  run: AIApplyRun,
  action: 'cancel' | 'retry' | 'complete',
  confirmNotSubmitted?: boolean,
) => void;

function downloadActivity(runs: AIApplyRun[]) {
  try {
    triggerDownload(
      new Blob([`\uFEFF${activityCsv(runs)}`], { type: 'text/csv;charset=utf-8' }),
      `ai-apply-activity-${localIsoDate()}.csv`,
    );
  } catch {
    // Ignore blob creation failures in restricted environments
  }
}

export function submittedProofCsv(runs: readonly AIApplyRun[]): string {
  const submitted = runs.filter((run) => run.status === 'submitted');
  const header =
    'Run ID,Title,Company,ATS Provider,Channel,Confirmation Proof,Attempts,Credit Charged,Submitted At';
  const rows = submitted.map((run) =>
    [
      run.id,
      run.jobTitle || '',
      run.jobCompany || '',
      run.atsProvider || 'generic',
      run.channel,
      run.confirmation ||
        (run.channel === 'email' ? 'Email delivery confirmed' : 'Employer portal confirmation'),
      run.totalAttempts ?? run.attempts,
      run.creditCharged ? 'yes' : 'no',
      run.updatedAt || run.queuedAt,
    ]
      .map(csvCell)
      .join(','),
  );
  return [header, ...rows].join('\n');
}

function downloadSubmittedProofCsv(runs: AIApplyRun[]) {
  try {
    triggerDownload(
      new Blob([`\uFEFF${submittedProofCsv(runs)}`], { type: 'text/csv;charset=utf-8' }),
      `ai-apply-proof-audit-${localIsoDate()}.csv`,
    );
  } catch {
    // Ignore blob creation failures in restricted environments
  }
}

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

function useActivitySearch(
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

/**
 * A list beside its inspector: one bordered surface, the inspector column
 * sticky on wide screens and absent (a side sheet takes over) on narrow ones.
 */
export function RunsSplit({
  list,
  inspector,
  label,
}: {
  list: ReactNode;
  inspector?: ReactNode;
  label?: string;
}) {
  return (
    <div
      aria-label={label}
      role={label ? 'group' : undefined}
      className={cn(
        'grid min-w-0 items-start rounded-xl border border-[var(--jobs-hairline)] bg-panel',
        inspector ? 'lg:grid-cols-[minmax(0,1fr)_minmax(20rem,25rem)]' : '',
      )}
    >
      <div className="min-w-0">{list}</div>
      {inspector ? (
        <div className="hidden min-w-0 self-stretch border-l border-[var(--jobs-hairline)] lg:block">
          <div className="lg:sticky lg:top-0 lg:max-h-[calc(100dvh-7.5rem)] lg:overflow-y-auto lg:overscroll-contain">
            {inspector}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function ActivityWorkbench({
  runs,
  busy,
  onRefresh,
  onAction,
  hasMore,
  loadingMore,
  historyError,
  onLoadMore,
  selectedRunId,
  onSelectRun,
  renderInspector,
  applicationById,
  onViewProof,
}: {
  runs: AIApplyRun[];
  busy: string | null;
  onRefresh: () => void;
  onAction: RunAction;
  hasMore: boolean;
  loadingMore: boolean;
  historyError: string;
  onLoadMore: () => void;
  selectedRunId?: string | null | undefined;
  onSelectRun?: ((run: AIApplyRun) => void) | undefined;
  renderInspector?: ((activeRun: AIApplyRun | null) => ReactNode) | undefined;
  applicationById?: ReadonlyMap<string, Application> | undefined;
  onViewProof?: ((run: AIApplyRun) => void) | undefined;
}) {
  // The filters live in the address, so a reload, a shared link or Back from a
  // job keeps them. Typing replaces the entry; a status, source or order
  // choice adds one, so Back steps to the previous choice, not every keystroke.
  const [searchParams, setSearchParams] = useSearchParams();
  const { query, status, origin, newestFirst } = activityFiltersFromUrl(searchParams);
  const setFilter = useCallback(
    (key: ActivityFilterParam, value: string | null, { replace }: { replace: boolean }) =>
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (value) next.set(key, value);
          else next.delete(key);
          return next;
        },
        { replace, state: AI_APPLY_OWN_REWRITE },
      ),
    [setSearchParams],
  );
  const search = useActivitySearch(query, status, origin, newestFirst);
  // History reads newest first; a filter or search asks the server for its own order.
  const filtered = useMemo(() => {
    if (search.active) return search.state.runs;
    return runs
      .map((run) => ({ run, at: Date.parse(run.updatedAt) }))
      .sort((a, b) => b.at - a.at || b.run.id.localeCompare(a.run.id))
      .map(({ run }) => run);
  }, [runs, search.active, search.state.runs]);
  const inspectedRun = useMemo(
    () => (selectedRunId ? (filtered.find((item) => item.id === selectedRunId) ?? null) : null),
    [filtered, selectedRunId],
  );
  const submittedRunsCount = useMemo(
    () => filtered.filter((item) => item.status === 'submitted').length,
    [filtered],
  );
  const showInspector = Boolean(renderInspector && filtered.length > 0);

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <div
        role="group"
        aria-label="Activity controls"
        className="flex flex-wrap items-center gap-1.5"
      >
        <input
          type="search"
          aria-label="Search activity"
          className={cn(APPLY_INPUT, 'h-8 w-full min-w-0 px-2.5 sm:w-auto sm:min-w-44 sm:flex-1')}
          placeholder="Search role, company, site or AI provider"
          maxLength={120}
          value={query}
          onChange={(event) => {
            const next = event.target.value;
            setFilter('q', next.trim() ? next : null, { replace: true });
          }}
        />
        <select
          aria-label="Activity status"
          className={cn(APPLY_INPUT, 'h-8 w-[calc(50%-0.1875rem)] min-w-0 px-2 sm:w-auto')}
          value={status}
          onChange={(event) =>
            setFilter('status', event.target.value === 'all' ? null : event.target.value, {
              replace: false,
            })
          }
        >
          <option value="all">All statuses</option>
          {Object.entries(STATUS_COPY).map(([id, item]) => (
            <option key={id} value={id}>
              {item.label}
            </option>
          ))}
        </select>
        <select
          aria-label="Job selection source"
          className={cn(APPLY_INPUT, 'h-8 w-[calc(50%-0.1875rem)] min-w-0 px-2 sm:w-auto')}
          value={origin}
          onChange={(event) =>
            setFilter('source', event.target.value === 'all' ? null : event.target.value, {
              replace: false,
            })
          }
        >
          <option value="all">All sources</option>
          <option value="manual">Picked by me</option>
          <option value="auto">Picked for me</option>
          <option value="hybrid">Picked in hybrid mode</option>
        </select>
        <button
          type="button"
          className={cn(APPLY_BTN_SOFT, 'h-8')}
          onClick={() => setFilter('sort', newestFirst ? 'oldest' : null, { replace: false })}
        >
          {newestFirst ? 'Newest first' : 'Oldest first'}
        </button>
        <span className="ml-auto flex items-center gap-1">
          <button
            type="button"
            className={APPLY_ICON_BTN}
            aria-label="Refresh activity"
            title="Refresh"
            onClick={() => {
              onRefresh();
              if (search.active) search.refresh();
            }}
          >
            <RefreshCw className="size-3.5" aria-hidden />
          </button>
          <MoreMenu label="Export activity" iconOnly width={240} hue="indigo">
            {(close) => (
              <>
                <MenuItem
                  icon={Download}
                  label="Export CSV"
                  hint={`${filtered.length} shown`}
                  close={close}
                  disabled={filtered.length === 0}
                  onClick={() => downloadActivity(filtered)}
                />
                <MenuItem
                  icon={Download}
                  label={`Export proof CSV (${submittedRunsCount})`}
                  hint="Submitted applications with their confirmation"
                  close={close}
                  disabled={submittedRunsCount === 0}
                  onClick={() => downloadSubmittedProofCsv(filtered)}
                />
              </>
            )}
          </MoreMenu>
        </span>
      </div>
      {search.active && search.ready && !search.state.loading ? (
        <p role="status" className="text-[12px] tabular-nums text-ink3">
          {filtered.length === 1
            ? '1 matching application'
            : `${filtered.length} matching applications`}
          {search.state.hasMore ? ' so far' : ''}.
          {search.state.runs.length > 199
            ? ' Older matches are a snapshot; refresh to pick up new ones.'
            : ''}
        </p>
      ) : null}
      <RunsSplit
        list={
          <RunsCard
            runs={filtered}
            busy={busy}
            onAction={onAction}
            title="Activity"
            chronological
            selectedRunId={inspectedRun?.id ?? null}
            onSelectRun={onSelectRun}
            onViewProof={onViewProof}
            applicationById={applicationById}
            filteredOut={search.active || (runs.length > 0 && filtered.length === 0)}
            emptyContent={
              search.active && !search.ready ? (
                <p
                  role="status"
                  className="px-3 py-4 text-center text-[length:var(--fs-xs)] text-ink3"
                >
                  Enter at least 3 characters to search all activity.
                </p>
              ) : search.active && search.state.loading ? (
                <p
                  role="status"
                  className="px-3 py-4 text-center text-[length:var(--fs-xs)] text-ink3"
                >
                  Searching all activity…
                </p>
              ) : undefined
            }
          />
        }
        inspector={
          showInspector && renderInspector ? (
            inspectedRun ? (
              renderInspector(inspectedRun)
            ) : (
              <ActivitySummary
                runs={filtered}
                status={status}
                onStatus={(next) =>
                  setFilter('status', next === 'all' ? null : next, { replace: false })
                }
              />
            )
          ) : null
        }
      />
      {(search.active ? search.state.error : historyError) ? (
        <p role="alert" className="text-[length:var(--fs-xs)] text-bad">
          {search.active ? search.state.error : historyError}
        </p>
      ) : null}
      {(search.active ? search.state.hasMore : hasMore) ? (
        <button
          type="button"
          className={cn(APPLY_BTN_SOFT, 'self-center')}
          disabled={search.active ? search.state.loadingMore : loadingMore}
          onClick={search.active ? () => void search.loadMore() : onLoadMore}
        >
          {(search.active ? search.state.loadingMore : loadingMore) ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
          ) : null}
          {search.active ? 'Load more matches' : 'Load older activity'}
        </button>
      ) : null}
    </div>
  );
}

const SUMMARY_ORDER: readonly AIApplyRunStatus[] = [
  'needs_user',
  'running',
  'queued',
  'submitted',
  'failed',
  'canceled',
];

/**
 * The inspector column before a run is picked: what the shown history adds up
 * to — each status as a filter, the success rate, and what stopped runs most.
 */
function ActivitySummary({
  runs,
  status,
  onStatus,
}: {
  runs: readonly AIApplyRun[];
  status: AIApplyRunStatus | 'all';
  onStatus: (status: AIApplyRunStatus | 'all') => void;
}) {
  const counts = new Map<AIApplyRunStatus, number>();
  const blockers = new Map<string, number>();
  for (const run of runs) {
    counts.set(run.status, (counts.get(run.status) ?? 0) + 1);
    if ((run.status === 'failed' || run.status === 'needs_user') && run.reason) {
      const label = needsUserReason(run.reason);
      blockers.set(label, (blockers.get(label) ?? 0) + 1);
    }
  }
  const applied = counts.get('submitted') ?? 0;
  const finished = applied + (counts.get('failed') ?? 0);
  const topBlockers = [...blockers.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  return (
    <aside aria-label="Activity summary" className="flex flex-col gap-4 p-4">
      <div>
        <p className="text-[length:var(--fs-xs)] font-semibold text-ink">
          {runs.length === 1 ? '1 application' : `${runs.length} applications`}
        </p>
        <p className="text-[12px] text-ink3">Pick one to see its steps.</p>
      </div>
      <ul aria-label="By status" className="grid grid-cols-2 gap-1">
        {SUMMARY_ORDER.filter((id) => counts.has(id)).map((id) => {
          const active = status === id;
          return (
            <li key={id}>
              <button
                type="button"
                aria-pressed={active}
                onClick={() => onStatus(active ? 'all' : id)}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] transition-colors duration-150 hover:bg-[var(--jobs-muted-fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
                  active && 'bg-[var(--jobs-muted-fill)]',
                )}
              >
                <span className={cn('font-medium', STATUS_COPY[id].tone.split(' ').at(-1))}>
                  {STATUS_COPY[id].label}
                </span>
                <span className="tabular-nums text-ink2">{counts.get(id)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {finished > 0 ? (
        <p className="text-[12px] text-ink3">
          <span className="font-semibold tabular-nums text-ink">
            {Math.round((applied / finished) * 100)}%
          </span>{' '}
          of finished runs applied ({applied} of {finished}).
        </p>
      ) : null}
      {topBlockers.length > 0 ? (
        <div>
          <p className="pb-1 text-[12px] font-medium text-ink3">What stopped runs</p>
          <ul className="grid gap-1">
            {topBlockers.map(([label, count]) => (
              <li key={label} className="flex items-start justify-between gap-3 text-[12px]">
                <span className="min-w-0 text-ink2">{label}</span>
                <span className="shrink-0 tabular-nums text-ink3">{count}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </aside>
  );
}

const GROUP_HEADING =
  'flex items-center gap-1.5 px-3 pb-1 pt-2.5 text-[12px] font-medium text-ink3';

export function RunsCard({
  runs,
  busy,
  onAction,
  chronological = false,
  showStartGuide = false,
  filteredOut = false,
  title = 'Applications',
  showTitle = false,
  emptyContent,
  selectedRunId = null,
  onSelectRun,
  onViewProof,
  headerActions,
  applicationById,
}: {
  runs: AIApplyRun[];
  busy: string | null;
  onAction: RunAction;
  /** One list in the given order (search results, history) rather than status groups. */
  chronological?: boolean;
  showStartGuide?: boolean;
  filteredOut?: boolean;
  /** Names the list for assistive tech; shown when `showTitle`. */
  title?: string;
  showTitle?: boolean;
  emptyContent?: ReactNode;
  selectedRunId?: string | null | undefined;
  onSelectRun?: ((run: AIApplyRun) => void) | undefined;
  onViewProof?: ((run: AIApplyRun) => void) | undefined;
  headerActions?: ReactNode;
  applicationById?: ReadonlyMap<string, Application> | undefined;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [rowUI, setRowUI] = useState<Map<string, StoredRunRowUI>>(new Map());
  const updateRowUI = useCallback<RowUIChange>((id, reviewKey, patch) => {
    setRowUI((previous) => {
      const saved = previous.get(id);
      const sameAttempt = saved?.reviewKey === reviewKey;
      const next = new Map(previous);
      next.set(id, {
        open: saved?.open,
        reviewing: sameAttempt ? saved?.reviewing : false,
        confirmNotSubmitted: sameAttempt ? saved?.confirmNotSubmitted : false,
        ...patch,
        reviewKey,
      });
      return next;
    });
  }, []);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const groups = useMemo(
    () =>
      chronological
        ? [{ id: 'results', title: '', items: runs }]
        : GROUPS.map((group) => ({
            id: group.id,
            title: group.title,
            items: runs.filter((run) => group.statuses.includes(run.status)),
          })).filter((group) => group.items.length > 0),
    [runs, chronological],
  );
  const virtualItems = useMemo<VirtualRunItem[]>(
    () =>
      groups.flatMap((group) => [
        ...(chronological
          ? []
          : [
              {
                kind: 'heading' as const,
                id: group.id,
                title: group.title,
                count: group.items.length,
              },
            ]),
        ...group.items.map((run) => ({ kind: 'run' as const, run })),
      ]),
    [groups, chronological],
  );
  // A status group already says the status; history and the Finished group need the word.
  const showStatusFor = (groupId: string) => chronological || groupId === 'done';

  const body =
    runs.length === 0 ? (
      (emptyContent ??
      (showStartGuide ? (
        <nav aria-label="Get started with AI Apply" className="flex flex-col gap-1.5 px-3 py-4">
          <p className="text-[length:var(--fs-xs)] font-medium text-ink">No applications yet</p>
          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] font-medium text-ink2">
            <li>
              <Link to={APPLY_CARDS.extension.to} className="hover:text-ink hover:underline">
                Set up extension
              </Link>
            </li>
            <li>
              <Link to={JOBS_PATHS.search} className="hover:text-ink hover:underline">
                Find jobs
              </Link>
            </li>
            <li>
              <Link to={JOBS_PATHS.applyCoverLetters} className="hover:text-ink hover:underline">
                Sample letters
              </Link>
            </li>
            <li>
              <Link to={APPLY_CARDS.answers.to} className="hover:text-ink hover:underline">
                Sample answers
              </Link>
            </li>
          </ul>
        </nav>
      ) : (
        <div className="px-3 py-5 text-center">
          <p className="text-[length:var(--fs-xs)] font-medium text-ink">
            {filteredOut ? 'No matching applications' : 'No applications yet'}
          </p>
          <p className="mt-0.5 text-[12px] text-ink3">
            {filteredOut
              ? 'Try another status, source or search.'
              : 'Queue a saved job to see each step here.'}
          </p>
        </div>
      )))
    ) : runs.length > VIRTUAL_RUN_THRESHOLD ? (
      <VirtualRunRows
        items={virtualItems}
        busy={busy}
        onAction={onAction}
        now={now}
        rowUI={rowUI}
        onRowUIChange={updateRowUI}
        selectedRunId={selectedRunId}
        onSelectRun={onSelectRun}
        onViewProof={onViewProof}
        applicationById={applicationById}
        chronological={chronological}
      />
    ) : (
      <div className="flex flex-col pb-1">
        {groups.map((group) => (
          <section
            key={group.id}
            aria-label={chronological ? 'Activity results' : group.title}
            className="flex flex-col"
          >
            {chronological ? null : (
              <h3 className={GROUP_HEADING}>
                {group.title}
                <span className="tabular-nums text-ink3/80">{group.items.length}</span>
              </h3>
            )}
            <ul className="flex flex-col divide-y divide-[var(--jobs-hairline)]">
              {group.items.map((run) => (
                <RunRow
                  key={run.id}
                  run={run}
                  application={applicationById?.get(run.applicationId) ?? null}
                  busy={busy}
                  onAction={onAction}
                  now={now}
                  rowUI={rowUIFor(run, rowUI.get(run.id))}
                  onRowUIChange={updateRowUI}
                  selected={selectedRunId === run.id}
                  onSelectRun={onSelectRun}
                  onViewProof={onViewProof}
                  showStatus={showStatusFor(group.id)}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
    );

  return (
    <section aria-label={title} className="flex min-w-0 flex-col">
      {showTitle || headerActions ? (
        <header className="flex min-h-11 min-w-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--jobs-hairline)] px-3 py-1.5">
          {showTitle ? (
            <h2 className="truncate text-[length:var(--fs-xs)] font-semibold text-ink">{title}</h2>
          ) : (
            <span />
          )}
          {headerActions ? (
            <div className="flex flex-wrap items-center gap-1.5">{headerActions}</div>
          ) : null}
        </header>
      ) : null}
      {body}
    </section>
  );
}

function VirtualRunRows({
  items,
  busy,
  onAction,
  now,
  rowUI,
  onRowUIChange,
  selectedRunId,
  onSelectRun,
  onViewProof,
  applicationById,
  chronological,
}: {
  items: VirtualRunItem[];
  busy: string | null;
  onAction: RunAction;
  now: number;
  rowUI: Map<string, StoredRunRowUI>;
  onRowUIChange: RowUIChange;
  selectedRunId?: string | null | undefined;
  onSelectRun?: ((run: AIApplyRun) => void) | undefined;
  onViewProof?: ((run: AIApplyRun) => void) | undefined;
  applicationById?: ReadonlyMap<string, Application> | undefined;
  chronological: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    getItemKey: (index) => {
      const item = items[index];
      if (!item) return index;
      return item.kind === 'heading' ? `group:${item.id}` : item.run.id;
    },
    estimateSize: (index) => (items[index]?.kind === 'heading' ? 30 : 64),
    overscan: 8,
  });

  return (
    <div
      ref={scrollRef}
      role="region"
      aria-label="Scrollable applications"
      tabIndex={0}
      className="overflow-y-auto overscroll-contain"
      style={{ height: '38rem', maxHeight: '60vh' }}
    >
      <ul className="relative" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((virtualRow) => {
          const item = items[virtualRow.index];
          if (!item) return null;
          return (
            <li
              key={virtualRow.key}
              data-index={virtualRow.index}
              ref={virtualizer.measureElement}
              className="absolute left-0 top-0 w-full border-b border-[var(--jobs-hairline)] last:border-0"
              style={{ transform: `translateY(${virtualRow.start}px)` }}
            >
              {item.kind === 'heading' ? (
                <h3 className={GROUP_HEADING}>
                  {item.title}
                  <span className="tabular-nums text-ink3/80">{item.count}</span>
                </h3>
              ) : (
                <RunRow
                  run={item.run}
                  application={applicationById?.get(item.run.applicationId) ?? null}
                  busy={busy}
                  onAction={onAction}
                  now={now}
                  asDiv
                  rowUI={rowUIFor(item.run, rowUI.get(item.run.id))}
                  onRowUIChange={onRowUIChange}
                  selected={selectedRunId === item.run.id}
                  onSelectRun={onSelectRun}
                  onViewProof={onViewProof}
                  showStatus={
                    chronological || ['submitted', 'failed', 'canceled'].includes(item.run.status)
                  }
                />
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function RunRowView({
  run,
  application = null,
  busy,
  onAction,
  now,
  asDiv = false,
  rowUI,
  onRowUIChange,
  selected = false,
  onSelectRun,
  onViewProof,
  showStatus,
}: {
  run: AIApplyRun;
  application?: Application | null | undefined;
  /** The AI Apply action in flight, if any; rows disable theirs meanwhile. */
  busy: string | null;
  onAction: RunAction;
  now: number;
  asDiv?: boolean;
  rowUI: RunRowUI;
  onRowUIChange: RowUIChange;
  selected?: boolean;
  onSelectRun?: ((run: AIApplyRun) => void) | undefined;
  onViewProof?: ((run: AIApplyRun) => void) | undefined;
  showStatus: boolean;
}) {
  return (
    <AIApplyRunRow
      run={run}
      application={application}
      busy={busy}
      now={now}
      as={asDiv ? 'div' : 'li'}
      ui={rowUI}
      selected={selected}
      showStatus={showStatus}
      onUIChange={(patch) => onRowUIChange(run.id, runUIKey(run), patch)}
      onAction={onAction}
      onSelect={onSelectRun}
      onViewProof={onViewProof}
    />
  );
}

const RunRow = memo(
  RunRowView,
  (before, after) =>
    (before.busy === null) === (after.busy === null) &&
    before.onAction === after.onAction &&
    before.asDiv === after.asDiv &&
    before.onRowUIChange === after.onRowUIChange &&
    before.rowUI.open === after.rowUI.open &&
    before.rowUI.reviewing === after.rowUI.reviewing &&
    before.rowUI.confirmNotSubmitted === after.rowUI.confirmNotSubmitted &&
    before.selected === after.selected &&
    before.onSelectRun === after.onSelectRun &&
    before.onViewProof === after.onViewProof &&
    before.showStatus === after.showStatus &&
    before.application === after.application &&
    before.now === after.now &&
    sameRunView(before.run, after.run),
);
