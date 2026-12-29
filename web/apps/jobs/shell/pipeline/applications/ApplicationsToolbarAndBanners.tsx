import { DownloadIcon, HistoryIcon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { Notice, Skeleton } from '@linearbits/design/components';
import { AuthButton } from '@/shell/auth/AuthButton';
import type {
  Application,
  ApplicationCounts,
  ApplicationStatus,
  FollowUp,
} from '@jobs/shell/jobs/data/jobsApi';
import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import type { PipelineStageId } from '@jobs/shell/hub/applications/pipelineMeta';
import type { stageCounts } from './PipelineBoard';
import { PipelineStageFilter } from './PipelineStageFilter';
import { PipelineFilters, PipelineFilterSummary } from './PipelineViewControls';
import { PipelineSearchBox, type PipelineSearchState } from './PipelineSearch';
import { TrackerInsights } from './TrackerStatsStrip';
import { applicationCompany, applicationTitle } from './applicationText';
import { downloadTrackerCsv } from './trackerCsv';
import { SNOOZE_OPTIONS } from './trackerSnooze';
import { TrackerSignalsMenu, type SnoozedEntry, type TrackerSignal } from './TrackerSignalsMenu';

export function BoardSkeleton() {
  return (
    <div className="grid gap-3 md:grid-cols-5" role="status" aria-label="Loading applications">
      {Array.from({ length: 5 }, (_, index) => (
        <div
          key={index}
          className="grid gap-2 rounded-[calc(var(--radius)+0.25rem)] bg-[var(--jobs-muted-fill)] p-2"
        >
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ))}
    </div>
  );
}

export function ApplicationsToolbarAndBanners({
  showHistory,
  historyCount,
  onToggleHistory,
  empty,
  filtering,
  signedIn,
  canWrite,
  privateHidden,
  activeStage,
  stageTotals,
  search,
  searchParams,
  filterRef,
  applications,
  counts,
  total,
  hasMore,
  loadingMore,
  error,
  needsRefresh,
  followUps,
  interviewEvents,
  loadedIds,
  signal,
  followUpCount,
  staleCount,
  snoozedEntries,
  visible,
  selectedVisible,
  onTypeSearch,
  onLeaveSearch,
  onSelectStage,
  onReplaceParam,
  onClearFilters,
  onToggleSignal,
  onOpenApplication,
  onWake,
  onWakeAll,
  onLoadMore,
  onReload,
  onBulkMove,
  onSnoozeApplications,
  onClearSelection,
}: {
  showHistory: boolean;
  historyCount: number;
  onToggleHistory: () => void;
  empty: boolean;
  filtering: boolean;
  signedIn: boolean;
  canWrite: boolean;
  privateHidden: boolean;
  activeStage: PipelineStageId | 'all';
  stageTotals: ReturnType<typeof stageCounts>;
  search: PipelineSearchState;
  searchParams: URLSearchParams;
  filterRef: React.RefObject<HTMLInputElement | null>;
  applications: readonly Application[];
  counts: ApplicationCounts | undefined;
  total: number;
  hasMore: boolean;
  loadingMore: boolean;
  error: string | null;
  needsRefresh: boolean;
  followUps: FollowUp[];
  interviewEvents: readonly InterviewEvent[];
  loadedIds: ReadonlySet<string>;
  signal: TrackerSignal | null;
  followUpCount: number;
  staleCount: number;
  snoozedEntries: SnoozedEntry[];
  visible: readonly Application[];
  selectedVisible: readonly Application[];
  onTypeSearch: (text: string) => void;
  onLeaveSearch: () => void;
  onSelectStage: (stage: PipelineStageId | 'all') => void;
  onReplaceParam: (name: string, value: string | null) => void;
  onClearFilters: () => void;
  onToggleSignal: (next: TrackerSignal) => void;
  onOpenApplication: (id: string) => void;
  onWake: (id: string) => void;
  onWakeAll: () => void;
  onLoadMore: () => void;
  onReload: () => void;
  onBulkMove: (apps: readonly Application[], status: ApplicationStatus) => void;
  onSnoozeApplications: (apps: readonly Application[], days: number) => void;
  onClearSelection: () => void;
}) {
  const accepted = applications.find(
    (a) => a.status === 'accepted' && a.historyReason !== 'archived',
  );

  return (
    <>
      {accepted ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-good/30 bg-good/10 px-3 py-1.5 text-[length:var(--fs-xs)] text-ink"
        >
          <span className="min-w-0">
            <strong>Offer accepted</strong> · {applicationTitle(accepted)}
            {applicationCompany(accepted) ? ` at ${applicationCompany(accepted)}` : ''}
          </span>
          <Button variant="quiet" size="xs" onClick={() => onOpenApplication(accepted.id)}>
            View offer
          </Button>
        </div>
      ) : null}

      {!empty || followUps.length > 0 ? (
        // One toolbar under the command row: find and narrow on the left, the reply rate on the
        // right. Refresh and the pipeline rules are in the command row's More menu.
        <div className="flex flex-wrap items-center gap-2">
          {!empty ? (
            <PipelineSearchBox
              search={search}
              inputRef={filterRef}
              onType={onTypeSearch}
              onLeave={onLeaveSearch}
            />
          ) : null}
          {!empty ? (
            <PipelineStageFilter
              activeStage={activeStage}
              stageTotals={stageTotals}
              onSelectStage={onSelectStage}
            />
          ) : null}
          {!empty ? (
            <PipelineFilters
              params={searchParams}
              mailEnabled={signedIn && !privateHidden}
              onChange={onReplaceParam}
              onClear={onClearFilters}
            />
          ) : null}
          {!empty && (historyCount > 0 || showHistory) ? (
            <button
              type="button"
              tabIndex={0}
              aria-pressed={showHistory}
              title="Rejected, withdrawn, unanswered, archived and inactive roles (60 days)"
              onClick={onToggleHistory}
              className="jobs-btn-soft whitespace-nowrap aria-pressed:border-accent aria-pressed:text-accent"
            >
              <HistoryIcon className="size-3.5" aria-hidden />
              {showHistory ? 'Hide history' : 'Show history'}
              <span className="tabular-nums">{historyCount}</span>
            </button>
          ) : null}
          {!empty || followUps.length > 0 ? (
            <TrackerSignalsMenu
              signal={signal}
              followUpCount={followUpCount}
              staleCount={staleCount}
              onToggleSignal={onToggleSignal}
              contactFollowUps={search.query ? [] : followUps}
              loadedIds={loadedIds}
              onOpenApplication={onOpenApplication}
              snoozed={snoozedEntries}
              onWake={onWake}
              onWakeAll={onWakeAll}
            />
          ) : null}
          {!empty && filtering ? (
            <Button size="xs" variant="quiet" onClick={onClearFilters}>
              Clear filters
            </Button>
          ) : null}
          {!empty && hasMore && (showHistory || filtering || loadingMore) ? (
            <span className="text-[12px] tabular-nums text-ink3">
              {loadingMore ? 'Loading more…' : `${applications.length} of ${total} loaded`}
            </span>
          ) : null}
          {!empty ? (
            // The reply-rate pill is a nice-to-have; on phones the toolbar keeps one row of filters.
            <div className="ml-auto flex items-center max-sm:hidden">
              <TrackerInsights
                applications={applications}
                counts={counts}
                interviews={interviewEvents}
                partial={hasMore}
                signedIn={signedIn}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      <PipelineFilterSummary params={searchParams} onChange={onReplaceParam} focusRef={filterRef} />

      {filtering && hasMore ? (
        <p className="-mt-1.5 px-1 text-[12px] text-ink3">
          Filtering the {applications.length} loaded of {total}.{' '}
          <button
            tabIndex={loadingMore ? -1 : 0}
            type="button"
            onClick={onLoadMore}
            disabled={loadingMore}
            className="font-medium text-ink hover:underline"
          >
            {loadingMore ? 'Loading roles…' : 'Load more roles'}
          </button>
        </p>
      ) : null}

      {!signedIn ? (
        <Notice
          compact
          className="rounded-lg shadow-none"
          badge="On this device"
          badgeTone="default"
          title="Your tracker is saved in this browser."
          description="Sign in to keep it in sync across devices. Everything here moves to your account."
          actions={<AuthButton variant="header" signInLabel="Sign in to sync" />}
        />
      ) : null}

      {error ? (
        <Notice
          compact
          badge="Not loaded"
          badgeTone="warning"
          title={
            empty
              ? 'Your applications did not load.'
              : 'Some applications did not load. The ones shown are safe.'
          }
          description={error}
          actions={
            <Button size="xs" onClick={empty ? onReload : onLoadMore}>
              Try again
            </Button>
          }
        />
      ) : null}

      {needsRefresh ? (
        <Notice
          compact
          badge="List changed"
          badgeTone="default"
          title="Tracker data changed while this list loaded."
          description="Refresh to reconcile totals, order, and any roles missing from these pages."
          actions={
            <Button size="xs" onClick={onReload}>
              Refresh tracker
            </Button>
          }
        />
      ) : null}

      {selectedVisible.length > 0 && canWrite ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--jobs-hairline)] bg-panel px-3 py-1.5 text-[length:var(--fs-xs)]">
          <span className="font-medium tabular-nums text-ink">
            {selectedVisible.length} selected
          </span>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-ink2">
              Move to
              <select
                defaultValue=""
                aria-label="Bulk move selected applications"
                onChange={(event) => {
                  const status = event.target.value as ApplicationStatus | '';
                  event.currentTarget.value = '';
                  if (status) onBulkMove(selectedVisible, status);
                }}
                className="h-7 rounded-md border border-edge bg-panel px-2 text-[length:var(--fs-xs)] text-ink"
              >
                <option value="" disabled>
                  Pick stage…
                </option>
                <option value="saved">Saved</option>
                <option value="in_progress">In progress</option>
                <option value="applied">Applied</option>
                <option value="interviewing">Interviewing</option>
                <option value="offer">Offer</option>
                <option value="rejected">Rejected</option>
                <option value="withdrawn">Withdrawn</option>
                <option value="no_response">No response</option>
              </select>
            </label>
            <select
              defaultValue=""
              aria-label="Snooze selected applications"
              onChange={(event) => {
                const days = Number(event.target.value);
                if (!days) return;
                onSnoozeApplications(selectedVisible, days);
                event.currentTarget.value = '';
              }}
              className="h-7 rounded-md border border-edge bg-panel px-2 text-[length:var(--fs-xs)] text-ink"
            >
              <option value="" disabled>
                Snooze…
              </option>
              {SNOOZE_OPTIONS.map((option) => (
                <option key={option.id} value={option.days}>
                  {option.label.replace('Snooze ', '')}
                </option>
              ))}
            </select>
            <button
              tabIndex={0}
              type="button"
              onClick={() => downloadTrackerCsv(selectedVisible)}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-edge bg-panel px-2 text-[length:var(--fs-xs)] font-medium text-ink2 hover:text-ink"
              title="Download selected applications as CSV"
            >
              <DownloadIcon className="h-3 w-3" aria-hidden />
              Export CSV
            </button>
            <button
              tabIndex={0}
              type="button"
              onClick={onClearSelection}
              className="h-7 px-1 text-[12px] font-medium text-ink3 hover:text-ink"
            >
              Clear
            </button>
          </div>
        </div>
      ) : null}

      {signal === 'stale' && visible.length > 0 && canWrite ? (
        <div
          data-testid="tracker-ghosted-triage-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-[length:var(--fs-xs)] text-ink"
        >
          <span>
            <strong>
              {visible.length} stale {visible.length === 1 ? 'application' : 'applications'}
            </strong>{' '}
            have gone quiet for 14+ days without an interview.
          </span>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <button
              tabIndex={0}
              type="button"
              onClick={() => onBulkMove(visible, 'no_response')}
              className="jobs-btn-soft !h-7 !px-2.5 !text-[12px]"
            >
              Archive all to No response
            </button>
            <button
              tabIndex={0}
              type="button"
              onClick={() => onSnoozeApplications(visible, 7)}
              className="jobs-btn-soft !h-7 !px-2.5 !text-[12px]"
            >
              Snooze 7d
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
