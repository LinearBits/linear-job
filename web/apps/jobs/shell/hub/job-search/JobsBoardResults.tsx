import { EyeOffIcon, Loader2Icon, XIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { Button } from '@linearbits/shared/ui/formControls';
import { Pager } from '@linearbits/shared/ui/Pager';
import { Notice, Skeleton } from '@linearbits/design/components';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import type { Application, JobStats, JobSummary, MatchMap } from '@jobs/shell/jobs/data/jobsApi';
import type { BoardEligibility } from '@jobs/lib/types/jobTypes';
import { SkillHoverProvider, SkillHoverZone } from '@jobs/shell/jobs/detail';
import { JobPreview } from './JobPreview';
import { VirtualJobRows } from './VirtualJobRows';
import { JobSearchEmptyResults } from './JobSearchEmptyResults';
import { JOB_COMPARE_LIMIT } from './useJobComparison';
import type { JobCardSignalVisibility } from './JobCard';
import type { JobsFilterState } from './jobsFilterConstants';

const EMPTY_PRIMARY =
  'jobs-primary-btn inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-[length:var(--fs-xs)] font-semibold';

function JobCardSkeleton() {
  return (
    <div className="jobs-card flex min-h-[15rem] flex-col">
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-center gap-2.5">
          <Skeleton className="h-7 w-7 shrink-0 rounded-md" />
          <Skeleton className="h-3 w-1/3" />
          <Skeleton className="ml-auto h-8 w-8 shrink-0 rounded-full" />
        </div>
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-3 w-3/5" />
        </div>
        <Skeleton className="h-3.5 w-1/4" />
        <div className="flex gap-1">
          <Skeleton className="h-5 w-14 rounded-md" />
          <Skeleton className="h-5 w-16 rounded-md" />
          <Skeleton className="h-5 w-12 rounded-md" />
        </div>
        <Skeleton className="h-10 w-10 shrink-0 rounded-full" />
      </div>
      <div className="flex justify-end gap-1.5 border-t border-[var(--jobs-hairline)] px-4 py-2.5">
        <Skeleton className="h-8 w-16" />
        <Skeleton className="h-8 w-16" />
      </div>
    </div>
  );
}

function JobRowSkeleton() {
  return (
    <div className="flex h-[62px] items-center gap-3 rounded-[calc(var(--radius)+4px)] border border-edge bg-panel px-3">
      <Skeleton className="h-10 w-10 shrink-0 rounded-[10px]" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <Skeleton className="h-3.5 w-2/5" />
        <Skeleton className="h-3 w-1/3" />
      </div>
      <Skeleton className="hidden h-5 w-24 shrink-0 rounded-full md:block" />
      <Skeleton className="h-8 w-16 shrink-0 rounded-lg" />
      <Skeleton className="h-8 w-16 shrink-0 rounded-lg" />
    </div>
  );
}

export function JobsBoardResults({
  jobs,
  displayJobs,
  unseenOnly,
  onToggleUnseenOnly,
  stats,
  loading,
  error,
  showErrorBanner,
  onDismissError,
  onRetry,
  density,
  signals,
  filter,
  eligibility,
  activeCount,
  newToday,
  viewedOnPageCount,
  nearMeActive,
  nearMeLabel,
  onClearNearMe,
  onFilter,
  onClearAll,
  onReturnFocus,
  onSaveAlert,
  matches,
  applicationsByJob,
  canSave,
  guestSave,
  focusedJobId,
  focusedIndex,
  previewJob,
  dockPreview,
  reveal,
  deckHeight,
  selected,
  onToggleSelect,
  onOpenCard,
  onOpen,
  onSave,
  onUnsave,
  onHideJob,
  onHideCompany,
  onAIApply,
  aiApplyProLocked,
  aiQueuedAppIds,
  aiApplyingJobId,
  viewedJobIds,
  onFocusByKey,
  onClosePreview,
  page,
  totalPages,
  pageSize,
  total,
  onPageChange,
}: {
  jobs: JobSummary[];
  displayJobs: JobSummary[];
  unseenOnly: boolean;
  onToggleUnseenOnly?: (() => void) | undefined;
  stats: JobStats | null;
  loading: boolean;
  error: string | null;
  showErrorBanner: boolean;
  onDismissError: () => void;
  onRetry: () => void;
  density: 'grid' | 'list';
  signals: JobCardSignalVisibility;
  filter: JobsFilterState;
  eligibility: BoardEligibility | null;
  activeCount: number;
  newToday: number;
  viewedOnPageCount: number;
  nearMeActive: boolean;
  nearMeLabel: string | null;
  onClearNearMe: () => void;
  onFilter: (next: JobsFilterState) => void;
  onClearAll: () => void;
  onReturnFocus: () => void;
  onSaveAlert?: (() => void) | undefined;
  matches: MatchMap;
  applicationsByJob: Map<string, Application>;
  canSave: boolean;
  guestSave: boolean;
  focusedJobId: string | null;
  focusedIndex: number;
  previewJob: JobSummary | null;
  dockPreview: boolean;
  reveal: { id: string; n: number } | null;
  deckHeight: number;
  selected: Map<string, JobSummary>;
  onToggleSelect: (job: JobSummary) => void;
  onOpenCard: (id: string) => void;
  onOpen: (id: string) => void;
  onSave: (jobId: string) => Promise<string | null>;
  onUnsave?: ((applicationId: string) => Promise<string | null>) | undefined;
  onHideJob?: ((jobId: string) => void) | undefined;
  onHideCompany?: ((job: JobSummary) => void) | undefined;
  onAIApply?: ((job: JobSummary) => Promise<void> | void) | undefined;
  aiApplyProLocked: boolean;
  aiQueuedAppIds?: ReadonlySet<string> | undefined;
  aiApplyingJobId: string | null;
  viewedJobIds?: ReadonlySet<string> | undefined;
  onFocusByKey: (id: string) => void;
  onClosePreview: (jobId: string) => void;
  page: number;
  totalPages: number;
  pageSize: number;
  total: number;
  onPageChange: (nextPage: number) => void;
}) {
  return (
    <>
      {showErrorBanner && (
        <div role="alert">
          <Notice
            badge="Unavailable"
            badgeTone="warning"
            title="Showing your last results"
            description={error ?? undefined}
            compact
            actions={
              <>
                <Button variant="ghost" size="xs" onClick={onRetry}>
                  Retry
                </Button>
                <Button
                  variant="quiet"
                  size="icon"
                  onClick={onDismissError}
                  aria-label="Dismiss error"
                >
                  <XIcon className="h-3.5 w-3.5" aria-hidden />
                </Button>
              </>
            }
          />
        </div>
      )}

      {loading && jobs.length === 0 ? (
        density === 'list' ? (
          <div className="flex flex-col gap-1.5">
            {Array.from({ length: 8 }).map((_, i) => (
              <JobRowSkeleton key={i} />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3 min-[1900px]:grid-cols-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <JobCardSkeleton key={i} />
            ))}
          </div>
        )
      ) : error && jobs.length === 0 ? (
        <JobsEmptyState
          art="search"
          role="alert"
          className="jobs-card"
          title="Couldn’t load jobs"
          hint={error}
          actions={
            <button tabIndex={0} type="button" onClick={onRetry} className={EMPTY_PRIMARY}>
              Try again
            </button>
          }
        />
      ) : jobs.length === 0 ? (
        <JobSearchEmptyResults
          filter={filter}
          eligibility={eligibility}
          activeCount={activeCount}
          activeTotal={stats?.activeTotal ?? 0}
          nearby={{ active: nearMeActive, label: nearMeLabel, clear: onClearNearMe }}
          onFilter={onFilter}
          onClearAll={onClearAll}
          onReturnFocus={onReturnFocus}
          onSaveAlert={onSaveAlert}
        />
      ) : (
        <div
          aria-busy={loading}
          className={cn('flex flex-col gap-3', loading && 'opacity-60 transition-opacity')}
        >
          {loading && (
            <div
              role="status"
              className="flex items-center gap-2 text-[length:var(--fs-xs)] text-ink3"
            >
              <Loader2Icon
                className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                aria-hidden
              />
              Updating results…
            </div>
          )}
          <div
            className={cn(
              'grid items-start gap-4',
              previewJob &&
                !dockPreview &&
                'xl:grid-cols-[minmax(0,1fr)_22rem] 2xl:grid-cols-[minmax(0,1fr)_25rem]',
            )}
          >
            <SkillHoverProvider>
              <SkillHoverZone>
                {newToday > 0 || (onToggleUnseenOnly && (viewedOnPageCount > 0 || unseenOnly)) ? (
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    {newToday > 0 ? (
                      <button
                        tabIndex={0}
                        type="button"
                        onClick={() => onFilter({ ...filter, postedWithinDays: '1' })}
                        className="inline-flex items-center gap-1.5 rounded-full border border-edge bg-panel px-3 py-1 text-[length:var(--fs-2xs)] font-medium text-ink2 transition-colors hover:border-edge2 hover:text-ink"
                        title="Show roles posted in the last 24 hours"
                      >
                        <span className="jobs-dot jobs-dot--good" aria-hidden />
                        {newToday.toLocaleString()} new today
                      </button>
                    ) : null}
                    {onToggleUnseenOnly && (viewedOnPageCount > 0 || unseenOnly) ? (
                      <button
                        tabIndex={0}
                        type="button"
                        aria-pressed={unseenOnly}
                        onClick={onToggleUnseenOnly}
                        className={cn(
                          'ml-auto inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[length:var(--fs-2xs)] font-medium transition-colors',
                          unseenOnly
                            ? 'border-[var(--jh-line)] bg-[var(--jobs-muted-fill)] text-ink'
                            : 'border-edge bg-panel text-ink3 hover:border-edge2 hover:text-ink',
                        )}
                        title="Hide roles you have already opened on this page"
                      >
                        <EyeOffIcon className="h-3 w-3" aria-hidden />
                        <span>
                          {unseenOnly
                            ? `Showing ${displayJobs.length} unseen (${viewedOnPageCount} viewed hidden)`
                            : `Unseen only (${jobs.length - viewedOnPageCount} of ${jobs.length})`}
                        </span>
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {unseenOnly && displayJobs.length === 0 ? (
                  <p role="status" className="px-2 py-8 text-center text-sm text-ink3">
                    You’ve viewed all roles on this page.
                  </p>
                ) : null}
                <VirtualJobRows
                  jobs={displayJobs}
                  density={density}
                  signalVisibility={signals}
                  matches={matches}
                  applicationsByJob={applicationsByJob}
                  canSave={canSave}
                  guestSave={guestSave}
                  activeJobId={previewJob?.id ?? focusedJobId}
                  reveal={reveal}
                  stickyOffset={deckHeight}
                  selected={selected}
                  selectDisabled={selected.size >= JOB_COMPARE_LIMIT}
                  onToggleSelect={onToggleSelect}
                  onOpen={onOpenCard}
                  onSave={onSave}
                  {...(onUnsave ? { onUnsave } : {})}
                  {...(onHideJob ? { onHide: onHideJob } : {})}
                  {...(onHideCompany ? { onHideCompany } : {})}
                  {...(onAIApply ? { onAIApply } : {})}
                  aiApplyProLocked={aiApplyProLocked}
                  aiQueuedAppIds={aiQueuedAppIds}
                  aiApplyingJobId={aiApplyingJobId}
                  viewedJobIds={viewedJobIds}
                />
              </SkillHoverZone>
            </SkillHoverProvider>

            {previewJob ? (
              <JobPreview
                docked={dockPreview}
                index={Math.max(0, focusedIndex)}
                count={displayJobs.length}
                onNavigate={(index) => {
                  const next = displayJobs[index];
                  if (next) onFocusByKey(next.id);
                }}
                onClose={() => onClosePreview(previewJob.id)}
                job={previewJob}
                match={matches[previewJob.id] ?? null}
                application={applicationsByJob.get(previewJob.id) ?? null}
                signals={signals}
                canSave={canSave}
                guestSave={guestSave}
                onOpen={onOpen}
                onSave={onSave}
                {...(onUnsave ? { onUnsave } : {})}
                {...(onAIApply ? { onAIApply } : {})}
                aiApplyProLocked={aiApplyProLocked}
                aiQueuedAppIds={aiQueuedAppIds}
                aiApplyingJobId={aiApplyingJobId}
              />
            ) : null}
          </div>
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex flex-col items-center gap-1 border-t border-[var(--jobs-hairline)] pb-2 pt-3">
          <Pager
            page={page - 1}
            pageCount={totalPages}
            onPageChange={(next) => {
              if (!loading) onPageChange(next + 1);
            }}
            label="Search results pages"
          />
          <p className="text-[length:var(--fs-xs)] tabular-nums text-ink3">
            Showing {((page - 1) * pageSize + 1).toLocaleString()}–
            {Math.min(page * pageSize, total).toLocaleString()} of {total.toLocaleString()} roles
            {totalPages * pageSize < total ? (
              <> · add a filter to see past the first {(totalPages * pageSize).toLocaleString()}</>
            ) : null}
          </p>
        </div>
      )}
    </>
  );
}
