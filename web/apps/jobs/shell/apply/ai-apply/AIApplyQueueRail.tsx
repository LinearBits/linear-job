import { useMemo, useState } from 'react';
import {
  ArrowUpToLine,
  Check,
  ExternalLink,
  Loader2,
  Mail,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { APPLY_BTN_SOFT, APPLY_INPUT } from '../applyUi';
import type { AIApplyRun, EmailApplyReview } from './aiApplyApi';
import type { AIApplyBatchAction } from './aiApplyCockpitApi';
import {
  APPLY_STAGES,
  applyHost,
  atsProviderLabel,
  canRetryRun,
  needsReviewBeforeRetry,
  runProgress,
  timeAgo,
} from './aiApplyHelpers';
import { needsUserReason } from './aiApplyReasonCopy';
import { awaitingAnswerApproval } from './aiApplyReviewApi';
import { safeExternalUrl } from '@jobs/lib/utils/url';

export type QueueFilter = 'all' | 'needs_user' | 'running' | 'queued';

interface AIApplyQueueRailProps {
  runs: AIApplyRun[];
  allActiveCount: number;
  activeTotal: number;
  emailReviews: EmailApplyReview[];
  selectedRunId: string | null;
  selectedEmailReviewId: string | null;
  filter: QueueFilter;
  busy: string | null;
  now: number;
  activeLimit: number;
  activeBusy: boolean;
  activeError: string;
  maxVisibleActive: number;
  activePageSize: number;
  checkedIds: ReadonlySet<string>;
  onToggleCheck: (id: string) => void;
  onSelectAllChecked: (ids: string[]) => void;
  onClearChecked: () => void;
  onBatchAction: (action: AIApplyBatchAction, runIds: string[]) => void;
  onPrioritizeRun: (run: AIApplyRun) => void;
  onSetFilter: (filter: QueueFilter) => void;
  onSelectRun: (run: AIApplyRun) => void;
  onSelectEmailReview: (review: EmailApplyReview) => void;
  onRunAction: (
    run: AIApplyRun,
    action: 'cancel' | 'retry' | 'complete',
    confirmNotSubmitted?: boolean,
  ) => void;
  onViewProof: (run: AIApplyRun) => void;
  onOpenDiscover: () => void;
  onOpenSaved: () => void;
  hasHistory?: boolean;
  onOpenActivity?: () => void;
  onLoadMore: (nextLimit: number) => void;
  onRetryActive: () => void;
}

export function AIApplyQueueRail({
  runs,
  allActiveCount,
  activeTotal,
  emailReviews,
  selectedRunId,
  selectedEmailReviewId,
  filter,
  busy,
  now,
  activeLimit,
  activeBusy,
  activeError,
  maxVisibleActive,
  activePageSize,
  checkedIds,
  onToggleCheck,
  onSelectAllChecked,
  onClearChecked,
  onBatchAction,
  onPrioritizeRun,
  onSetFilter,
  onSelectRun,
  onSelectEmailReview,
  onRunAction,
  onViewProof,
  onOpenDiscover,
  onOpenSaved,
  hasHistory = false,
  onOpenActivity,
  onLoadMore,
  onRetryActive,
}: AIApplyQueueRailProps) {
  const [search, setSearch] = useState('');
  const pending = busy !== null;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return runs;
    return runs.filter((r) =>
      `${r.jobTitle} ${r.jobCompany} ${r.atsProvider} ${r.siteKey}`.toLowerCase().includes(q),
    );
  }, [runs, search]);

  const groups = useMemo(() => {
    const needs = filtered.filter((r) => r.status === 'needs_user');
    const running = filtered.filter((r) => r.status === 'running');
    const queued = filtered.filter((r) => r.status === 'queued');
    return [
      { id: 'needs', title: 'Needs you', tone: 'warn' as const, items: needs },
      { id: 'running', title: 'Applying now', tone: 'live' as const, items: running },
      { id: 'queued', title: 'Queued', tone: 'neutral' as const, items: queued },
    ].filter((g) => g.items.length > 0);
  }, [filtered]);

  const visibleRunIds = useMemo(() => filtered.map((r) => r.id), [filtered]);
  const selectedArray = useMemo(
    () => visibleRunIds.filter((id) => checkedIds.has(id)),
    [visibleRunIds, checkedIds],
  );
  const selectedRuns = useMemo(
    () => filtered.filter((r) => checkedIds.has(r.id)),
    [filtered, checkedIds],
  );
  const canBatchPrioritize = selectedRuns.some((r) => r.status === 'queued');
  const canBatchRetry = selectedRuns.some(
    (r) =>
      r.channel === 'browser' &&
      canRetryRun(r) &&
      !needsReviewBeforeRetry(r) &&
      !awaitingAnswerApproval(r),
  );
  const allVisibleChecked =
    visibleRunIds.length > 0 && selectedArray.length === visibleRunIds.length;

  const filterTabs: { id: QueueFilter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'needs_user', label: 'Needs you' },
    { id: 'running', label: 'Live' },
    { id: 'queued', label: 'Queued' },
  ];

  return (
    <section aria-labelledby="ai-apply-current-apps" className="ai-rail">
      <div className="ai-rail__head">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            {visibleRunIds.length > 0 ? (
              <input
                type="checkbox"
                aria-label="Select all visible queue runs"
                checked={allVisibleChecked}
                onChange={(e) =>
                  e.target.checked ? onSelectAllChecked(visibleRunIds) : onClearChecked()
                }
                className="size-3.5 shrink-0 accent-[var(--accent)]"
              />
            ) : null}
            <h2
              id="ai-apply-current-apps"
              className="truncate text-[12px] font-semibold tracking-[-0.01em] text-ink"
            >
              Current applications
            </h2>
            <span className="shrink-0 text-[11px] font-normal tabular-nums text-ink3">
              ({activeTotal || allActiveCount})
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={onOpenDiscover}
              className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] font-medium text-ink2 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
              title="Open Company Radar (D)"
            >
              Radar
            </button>
            <button
              type="button"
              onClick={onOpenSaved}
              className="inline-flex h-6 items-center gap-0.5 rounded bg-[var(--jobs-muted-fill)] px-1.5 text-[11px] font-medium text-ink transition-colors hover:brightness-95"
              title="Add from saved jobs"
            >
              <Plus className="size-3" aria-hidden />
              Add jobs
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1" role="tablist" aria-label="Filter queue by status">
          {filterTabs.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={filter === item.id}
              onClick={() => onSetFilter(item.id)}
              className={cn(
                'h-6 flex-1 rounded px-1.5 text-[11px] font-medium transition-colors',
                filter === item.id
                  ? 'bg-[var(--jobs-muted-fill)] text-ink'
                  : 'text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-ink3"
            aria-hidden
          />
          <input
            type="search"
            aria-label="Filter queue"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter role, company, ATS…"
            className={cn(APPLY_INPUT, 'h-7 w-full pl-6 pr-2 text-[11px]')}
          />
        </div>

        {selectedArray.length > 0 ? (
          <div
            role="toolbar"
            aria-label="Bulk queue actions"
            className="flex flex-wrap items-center gap-1 rounded-md bg-[var(--jobs-muted-fill)] px-2 py-1 text-[11px]"
          >
            <span className="font-semibold tabular-nums text-ink">{selectedArray.length} sel</span>
            {canBatchPrioritize ? (
              <button
                type="button"
                disabled={pending}
                onClick={() => onBatchAction('prioritize', selectedArray)}
                className="rounded px-1.5 py-0.5 font-medium text-ink hover:bg-panel disabled:opacity-50"
                title="Move selected queued runs to the top"
              >
                Top
              </button>
            ) : null}
            {canBatchRetry ? (
              <button
                type="button"
                disabled={pending}
                onClick={() => onBatchAction('retry', selectedArray)}
                className="rounded px-1.5 py-0.5 font-medium text-ink hover:bg-panel disabled:opacity-50"
              >
                Retry
              </button>
            ) : null}
            <button
              type="button"
              disabled={pending}
              onClick={() => onBatchAction('cancel', selectedArray)}
              className="rounded px-1.5 py-0.5 font-medium text-bad hover:bg-panel disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onClearChecked}
              className="ml-auto text-ink3 hover:text-ink"
            >
              Clear
            </button>
          </div>
        ) : null}
      </div>

      <div className="ai-rail__scroll">
        {emailReviews.length > 0 && (filter === 'all' || filter === 'needs_user') ? (
          <div>
            <div className="ai-rail__group" data-tone="warn">
              <span>Email reviews</span>
              <span className="tabular-nums">{emailReviews.length}</span>
            </div>
            <ul aria-label="Held application emails">
              {emailReviews.map((review) => {
                const selected = selectedEmailReviewId === review.id;
                return (
                  <li
                    key={review.id}
                    data-selected={selected ? 'true' : undefined}
                    className="ai-qrow"
                  >
                    <Mail className="size-3.5 shrink-0 text-warn" aria-hidden />
                    <button
                      type="button"
                      aria-pressed={selected}
                      onClick={() => onSelectEmailReview(review)}
                      className="ai-qrow__trigger"
                    >
                      <span className="truncate text-[12px] font-medium leading-4 text-ink">
                        {review.jobTitle || 'Email application'}
                      </span>
                      <span className="truncate text-[11px] leading-3.5 text-ink3">
                        {review.jobCompany || review.toAddress}
                      </span>
                    </button>
                    <span className="relative z-[1] shrink-0 rounded bg-warnbg px-1.5 py-0.5 text-[10px] font-semibold text-warn">
                      Review
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        {groups.length === 0 && emailReviews.length === 0 ? (
          <div className="flex flex-col items-start gap-2 px-3 py-5 text-[12px] text-ink3">
            <p className="font-medium text-ink">
              {filter !== 'all' || search.trim()
                ? 'No active runs match this filter.'
                : hasHistory
                  ? 'No applications need attention right now.'
                  : 'Queue is clear'}
            </p>
            {filter !== 'all' || search.trim() ? (
              <button
                type="button"
                className={APPLY_BTN_SOFT}
                onClick={() => {
                  onSetFilter('all');
                  setSearch('');
                }}
              >
                Show all ({allActiveCount})
              </button>
            ) : hasHistory && onOpenActivity ? (
              <button type="button" className={APPLY_BTN_SOFT} onClick={onOpenActivity}>
                View activity
              </button>
            ) : (
              <p className="text-[11px] leading-4">
                Open Company Radar or choose saved roles to get started.
              </p>
            )}
          </div>
        ) : (
          groups.map((group) => (
            <section key={group.id} aria-label={group.title}>
              <div className="ai-rail__group" data-tone={group.tone}>
                <span>{group.title}</span>
                <span className="tabular-nums">{group.items.length}</span>
              </div>
              <ul aria-label={group.title}>
                {group.items.map((run) => {
                  const selected = selectedEmailReviewId === null && selectedRunId === run.id;
                  const checked = checkedIds.has(run.id);
                  const title = run.jobTitle || 'Untitled role';
                  const company = run.jobCompany || '';
                  const ats = atsProviderLabel(run.atsProvider) || applyHost(run.applyUrl);
                  const progress = runProgress(run);
                  const stageName =
                    progress > 0
                      ? APPLY_STAGES[Math.min(progress - 1, APPLY_STAGES.length - 1)]
                      : '';
                  const externalUrl = safeExternalUrl(run.applyUrl);
                  const canRetry = run.channel === 'browser' && canRetryRun(run);
                  const reviewRequired = needsReviewBeforeRetry(run);
                  const finishable = run.status === 'needs_user' && (!reviewRequired || !canRetry);
                  const label = `${title}${company ? ` at ${company}` : ''}`;
                  const blockerText =
                    run.status === 'needs_user' ? needsUserReason(run.reason) : '';

                  return (
                    <li
                      key={run.id}
                      data-selected={selected ? 'true' : undefined}
                      className="ai-qrow"
                    >
                      <div className="relative z-[1] flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          aria-label={`Select ${label}`}
                          checked={checked}
                          onChange={() => onToggleCheck(run.id)}
                          className="size-3.5 shrink-0 accent-[var(--accent)]"
                        />
                        <span className="ai-qrow__dot" data-status={run.status} aria-hidden />
                      </div>

                      <button
                        type="button"
                        aria-pressed={selected}
                        aria-label={label}
                        onClick={() => onSelectRun(run)}
                        className="ai-qrow__trigger"
                      >
                        <span className="flex min-w-0 items-baseline gap-1 text-[12px] leading-4">
                          <span className="min-w-0 truncate font-medium text-ink">{title}</span>
                          {company ? (
                            <span className="shrink-0 truncate text-[11px] text-ink3">
                              {company}
                            </span>
                          ) : null}
                        </span>
                        <span className="flex min-w-0 items-center gap-1 text-[11px] leading-3.5 tabular-nums text-ink3">
                          {run.status === 'running' ? (
                            <span className="font-medium text-ink2">
                              {stageName || 'Running'} {progress}/5
                            </span>
                          ) : run.status === 'needs_user' ? (
                            <span className="truncate font-medium text-warn" title={blockerText}>
                              {blockerText}
                            </span>
                          ) : (
                            <span>{timeAgo(run.queuedAt, now) || 'Queued'}</span>
                          )}
                          {ats && run.status !== 'needs_user' ? (
                            <>
                              <span aria-hidden>·</span>
                              <span className="truncate">{ats}</span>
                            </>
                          ) : null}
                        </span>
                        {run.status === 'running' ? (
                          <span
                            role="progressbar"
                            aria-label={`${title} application progress`}
                            aria-valuemin={0}
                            aria-valuemax={APPLY_STAGES.length}
                            aria-valuenow={progress}
                            aria-valuetext={stageName || 'Starting'}
                            className="mt-1 block h-0.5 w-full overflow-hidden rounded-full bg-[var(--jobs-hairline)]"
                          >
                            <span
                              className="block h-full rounded-full bg-[var(--accent)] transition-[width]"
                              style={{
                                width: `${Math.round((progress / APPLY_STAGES.length) * 100)}%`,
                              }}
                            />
                          </span>
                        ) : null}
                      </button>

                      <div className="relative z-[1] flex shrink-0 items-center gap-1">
                        {run.status === 'needs_user' && reviewRequired ? (
                          <button
                            type="button"
                            aria-label={`Review outcome for ${title}`}
                            onClick={() => onSelectRun(run)}
                            className="rounded bg-warnbg px-1.5 py-0.5 text-[10px] font-semibold text-warn hover:brightness-95"
                          >
                            Review
                          </button>
                        ) : finishable ? (
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => onRunAction(run, 'complete')}
                            className="rounded bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 text-[10px] font-medium text-ink2 hover:text-ink disabled:opacity-50"
                          >
                            I finished it
                          </button>
                        ) : null}
                        <MoreMenu label={`Actions for ${label}`} iconOnly width={200} hue="indigo">
                          {(close) => (
                            <>
                              {run.status === 'queued' ? (
                                <MenuItem
                                  icon={ArrowUpToLine}
                                  label="Move to top"
                                  close={close}
                                  disabled={pending}
                                  onClick={() => onPrioritizeRun(run)}
                                />
                              ) : null}
                              {finishable ? (
                                <MenuItem
                                  icon={Check}
                                  label="I finished it"
                                  close={close}
                                  disabled={pending}
                                  onClick={() => onRunAction(run, 'complete')}
                                />
                              ) : null}
                              {canRetry && !reviewRequired && !awaitingAnswerApproval(run) ? (
                                <MenuItem
                                  icon={RotateCcw}
                                  label="Retry"
                                  close={close}
                                  disabled={pending}
                                  onClick={() => onRunAction(run, 'retry')}
                                />
                              ) : null}
                              {run.status === 'submitted' ? (
                                <MenuItem
                                  icon={ShieldCheck}
                                  label="View proof"
                                  close={close}
                                  opensDialog
                                  onClick={() => onViewProof(run)}
                                />
                              ) : null}
                              {externalUrl ? (
                                <MenuItem
                                  icon={ExternalLink}
                                  label="Employer site"
                                  close={close}
                                  onClick={() =>
                                    window.open(externalUrl, '_blank', 'noopener,noreferrer')
                                  }
                                />
                              ) : null}
                              <MenuItem
                                icon={XCircle}
                                label="Cancel"
                                close={close}
                                disabled={pending}
                                onClick={() => onRunAction(run, 'cancel')}
                              />
                            </>
                          )}
                        </MoreMenu>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}

        {activeTotal > runs.length || activeLimit > 100 || activeError ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--jobs-hairline)] px-2.5 py-2 text-[11px] text-ink3">
            {activeError ? (
              <>
                <span role="alert" className="truncate text-bad">
                  {activeError}
                </span>
                <button
                  type="button"
                  className={APPLY_BTN_SOFT}
                  disabled={activeBusy}
                  onClick={onRetryActive}
                >
                  Retry
                </button>
              </>
            ) : (
              <>
                <span className="tabular-nums">
                  Showing {runs.length} of {activeTotal} active applications
                </span>
                {activeTotal > runs.length && activeLimit < maxVisibleActive ? (
                  <button
                    type="button"
                    className={APPLY_BTN_SOFT}
                    disabled={activeBusy}
                    onClick={() =>
                      onLoadMore(Math.min(activeLimit + activePageSize, maxVisibleActive))
                    }
                  >
                    {activeBusy ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
                    Load 50 more active applications
                  </button>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </div>

      <div className="ai-rail__foot">
        <span className="inline-flex items-center gap-1">
          <kbd className="ai-kbd">J</kbd>
          <kbd className="ai-kbd">K</kbd>
          <span>nav</span>
          <kbd className="ai-kbd ml-1">X</kbd>
          <span>sel</span>
          <kbd className="ai-kbd ml-1">D</kbd>
          <span>radar</span>
        </span>
      </div>
    </section>
  );
}
