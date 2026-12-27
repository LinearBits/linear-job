import { useCallback, useMemo, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { DownloadIcon, Loader2Icon, RefreshCwIcon } from 'lucide-react';
import { csvCell } from '@linearbits/shared/csv';
import { useToast } from '@linearbits/shared/ui/toast';
import { cn } from '@/lib/utils/cn';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { localIsoDate } from '@jobs/lib/format/isoDate';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { APPLY_BTN_SOFT, APPLY_ICON_BTN, APPLY_INPUT } from '../applyUi';
import type { AIApplyRun, AIApplyRunStatus } from './aiApplyApi';
import {
  AI_APPLY_OWN_REWRITE,
  STATUS_COPY,
  activityCsv,
  activityFiltersFromUrl,
  sameRunView,
  stopReason,
  type ActivityFilterParam,
} from './aiApplyHelpers';
import { triggerDownload } from '@jobs/shell/hub/resume-lab/applicantKitExport';
import { useActivitySearch } from './useActivitySearch';
import { RunsCard, type RunAction } from './AIApplyRunsCard';

export { RunsCard, activityCsv, sameRunView };

function downloadActivity(runs: AIApplyRun[]) {
  triggerDownload(
    new Blob([`\uFEFF${activityCsv(runs)}`], { type: 'text/csv;charset=utf-8' }),
    `ai-apply-activity-${localIsoDate()}.csv`,
  );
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
      run.finishedAt || run.updatedAt || run.queuedAt,
    ]
      .map(csvCell)
      .join(','),
  );
  return [header, ...rows].join('\n');
}

function downloadSubmittedProofCsv(runs: AIApplyRun[]) {
  triggerDownload(
    new Blob([`\uFEFF${submittedProofCsv(runs)}`], { type: 'text/csv;charset=utf-8' }),
    `ai-apply-proof-audit-${localIsoDate()}.csv`,
  );
}

/** A list beside its inspector: one bordered surface, the inspector column sticky. */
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
        inspector ? 'grid-cols-[minmax(0,1fr)_minmax(20rem,25rem)]' : '',
      )}
    >
      <div className="min-w-0">{list}</div>
      {inspector ? (
        <div className="min-w-0 self-stretch border-l border-[var(--jobs-hairline)]">
          <div className="sticky top-0 max-h-[calc(100dvh-7.5rem)] overflow-y-auto overscroll-contain">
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
  const { push: toast } = useToast();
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
    if (search.active) {
      // The live list is fresher than a search page read before the run changed.
      const live = new Map(runs.map((run) => [run.id, run]));
      return search.state.runs.map((run) => {
        const fresh = live.get(run.id);
        return fresh && Date.parse(fresh.updatedAt) > Date.parse(run.updatedAt) ? fresh : run;
      });
    }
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
  const searchFailed = search.active && Boolean(search.state.error) && filtered.length === 0;
  const exportRuns = (download: (runs: AIApplyRun[]) => void) => {
    try {
      download(filtered);
    } catch {
      toast('Could not export your activity. Try again.', 'bad');
    }
  };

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
          tabIndex={0}
          type="button"
          className={cn(APPLY_BTN_SOFT, 'h-8')}
          onClick={() => setFilter('sort', newestFirst ? 'oldest' : null, { replace: false })}
        >
          {newestFirst ? 'Newest first' : 'Oldest first'}
        </button>
        <span className="ml-auto flex items-center gap-1">
          <button
            tabIndex={0}
            type="button"
            className={APPLY_ICON_BTN}
            aria-label="Refresh activity"
            title="Refresh"
            onClick={() => {
              onRefresh();
              if (search.active) search.refresh();
            }}
          >
            <RefreshCwIcon className="size-3.5" aria-hidden />
          </button>
          <MoreMenu label="Export activity" iconOnly width={240} hue="indigo">
            {(close) => (
              <>
                <MenuItem
                  icon={DownloadIcon}
                  label="Export CSV"
                  hint={`${filtered.length} shown`}
                  close={close}
                  disabled={filtered.length === 0}
                  onClick={() => exportRuns(downloadActivity)}
                />
                <MenuItem
                  icon={DownloadIcon}
                  label={`Export proof CSV (${submittedRunsCount})`}
                  hint="Submitted applications with their confirmation"
                  close={close}
                  disabled={submittedRunsCount === 0}
                  onClick={() => exportRuns(downloadSubmittedProofCsv)}
                />
              </>
            )}
          </MoreMenu>
        </span>
      </div>
      {search.active && search.ready && !search.state.loading && !searchFailed ? (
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
              ) : searchFailed ? (
                <JobsInlineError
                  className="m-2"
                  message="Could not search your activity."
                  retryLabel="Try again"
                  onRetry={search.refresh}
                />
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
      {!searchFailed && (search.active ? search.state.error : historyError) ? (
        <p role="alert" className="text-[length:var(--fs-xs)] text-bad">
          {search.active ? search.state.error : historyError}
        </p>
      ) : null}
      {(search.active ? search.state.hasMore : hasMore) ? (
        <button
          tabIndex={0}
          type="button"
          className={cn(APPLY_BTN_SOFT, 'self-center')}
          disabled={search.active ? search.state.loadingMore : loadingMore}
          onClick={search.active ? () => void search.loadMore() : onLoadMore}
        >
          {(search.active ? search.state.loadingMore : loadingMore) ? (
            <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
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
      const label = stopReason(run);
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
                tabIndex={0}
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
