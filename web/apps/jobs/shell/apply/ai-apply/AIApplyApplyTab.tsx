import { useEffect, useState, type MutableRefObject, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import { BookOpenIcon, BookmarkIcon, LayersIcon, SparklesIcon } from 'lucide-react';
import { ErrorBoundary } from '@/shell/ErrorBoundary';
import { leaveUnsaved } from '@jobs/hooks/useUnsavedEdits';
import { JobsSegmented } from '@jobs/design/components/JobsCommandRow';
import { APPLY_CARDS, JOBS_PATHS } from '@jobs/jobsPaths';
import type { CompanionBridgeState } from '@jobs/shell/hub/shared/useCompanionBridge';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { SideSheet } from '@jobs/shell/pipeline/SideSheet';
import { useAnswerRequests } from '../answers/useAnswerRequests';
import { APPLY_BTN_PRIMARY, APPLY_BTN_SECONDARY } from '../applyUi';
import type {
  AIApplyOverview,
  AIApplyRun,
  AIApplySettingsPatch,
  EmailApplyReview,
} from './aiApplyApi';
import type { AIApplyBatchAction } from './aiApplyCockpitApi';
import { AIApplyControlRail } from './AIApplyControlRail';
import { AIApplyEmailReviews } from './AIApplyEmailReviews';
import { AIApplyLiveCockpit } from './AIApplyLiveCockpit';
import { AIApplyQueueRail, type QueueFilter } from './AIApplyQueueRail';
import { AIApplyReadyCard } from './AIApplyReadyCard';
import { AIApplyRunInspector } from './AIApplyRunInspector';
import { HomeDiscover } from '@jobs/shell/dashboard/HomeDiscover';
import { useHomeDiscover } from '@jobs/shell/dashboard/useHomeDiscover';

function DiscoveryPanel() {
  const data = useHomeDiscover();
  return (
    <div className="grid min-w-0 gap-3">
      <nav aria-label="Role capture" className="flex flex-wrap gap-2">
        <Link to={JOBS_PATHS.search} className="jobs-btn-hue">
          Save a role
        </Link>
        <Link
          to={`${JOBS_PATHS.settings}/connections#${APPLY_CARDS.extension.id}`}
          className="jobs-btn-soft"
        >
          Job Companion
        </Link>
      </nav>
      <HomeDiscover data={data} />
    </div>
  );
}

import type { AIApplyColumns } from './useAIApplyColumns';
import { ACTIVE_PAGE_SIZE, ENGINE_TOGGLE_ID, MAX_VISIBLE_ACTIVE } from './useAIApplyData';

export type CockpitStage = 'inspector' | 'discover' | 'saved';

interface AIApplyApplyTabProps {
  overview: AIApplyOverview;
  bridgeState: CompanionBridgeState;
  cockpitRun: AIApplyRun | null;
  queuedCount: number;
  activeTotal: number;
  busy: string | null;
  now: number;
  stage: CockpitStage;
  controlsOpen: boolean;
  columns: AIApplyColumns;
  stageRef: RefObject<HTMLDivElement | null>;
  discoveryRef: RefObject<HTMLElement | null>;
  queueBuilderRef: RefObject<HTMLDivElement | null>;
  readySearchRef: RefObject<HTMLInputElement | null>;
  filteredQueueRuns: AIApplyRun[];
  activeRuns: AIApplyRun[];
  selectedQueueRun: AIApplyRun | null;
  runStatusFilter: QueueFilter;
  activeLimit: number;
  activeBusy: boolean;
  activeError: string;
  activeRequestedLimit: MutableRefObject<number>;
  emailReviews: EmailApplyReview[];
  emailReviewHasMore: boolean;
  emailReviewError: string;
  emailReviewMoreError: string;
  emailReviewLoading: boolean;
  emailReviewLoadingMore: boolean;
  /** Asks first when the inspector holds unsaved edits; `then` runs once it has moved. */
  onSetStage: (stage: CockpitStage, then?: () => void) => void;
  /** Brings the inspector on screen where it sits under the queue. */
  onRevealStage: () => void;
  onCloseControlsDrawer: () => void;
  onUpdateSettings: (patch: AIApplySettingsPatch) => void;
  onToggleBrowserRunner: (enabled: boolean) => void;
  onRunNow: () => void;
  onOpenPreflight: () => void;
  onOpenSetup: () => void;
  onOpenActivity: () => void;
  onSetRunStatusFilter: (status: QueueFilter) => void;
  onSelectRun: (run: AIApplyRun) => void;
  onViewProof: (run: AIApplyRun) => void;
  onRunAction: (
    run: AIApplyRun,
    action: 'cancel' | 'retry' | 'complete',
    confirm?: boolean,
  ) => void;
  onBatchAction: (action: AIApplyBatchAction, runIds: string[]) => Promise<boolean>;
  onPrioritizeRun: (run: AIApplyRun) => void;
  onFocusRunTab: (run: AIApplyRun) => Promise<void>;
  onReloadOverview: () => void;
  onAllowConsents: (run: AIApplyRun) => void;
  onAnswerSaved: () => void;
  onWakeRunner: () => Promise<void>;
  onRefreshExpandedActive: (limit: number, incremental?: boolean) => Promise<void>;
  onApplicationsLoaded: (apps: Application[]) => void;
  onQueueSavedJobs: (
    applicationIds: string[],
  ) => Promise<{ queuedRuns: Pick<AIApplyRun, 'id' | 'applicationId'>[]; staleIds: string[] }>;
  onRefreshEmailReviews: () => void;
  onLoadMoreEmailReviews: () => Promise<boolean>;
  onResolveEmailReview: (
    id: string,
    resolution: 'confirmed_sent' | 'confirmed_not_sent',
    note: string,
  ) => Promise<boolean>;
}

/**
 * Unified single-screen split workbench for AI Apply:
 * Left rail (Queue + pinned Needs you + batch controls),
 * Center stage (Inspector / Companies / Saved jobs + docked live event stream),
 * Right rail / drawer (Engine controls, guardrails, pacing, live readiness).
 */
export function AIApplyApplyTab({
  overview,
  bridgeState,
  cockpitRun,
  queuedCount,
  activeTotal,
  busy,
  now,
  stage,
  controlsOpen,
  columns,
  stageRef,
  discoveryRef,
  queueBuilderRef,
  readySearchRef,
  filteredQueueRuns,
  activeRuns,
  selectedQueueRun,
  runStatusFilter,
  activeLimit,
  activeBusy,
  activeError,
  activeRequestedLimit,
  emailReviews,
  emailReviewHasMore,
  emailReviewError,
  emailReviewMoreError,
  emailReviewLoading,
  emailReviewLoadingMore,
  onSetStage,
  onRevealStage,
  onCloseControlsDrawer,
  onUpdateSettings,
  onToggleBrowserRunner,
  onRunNow,
  onOpenPreflight,
  onOpenSetup,
  onOpenActivity,
  onSetRunStatusFilter,
  onSelectRun,
  onViewProof,
  onRunAction,
  onBatchAction,
  onPrioritizeRun,
  onFocusRunTab,
  onReloadOverview,
  onAllowConsents,
  onAnswerSaved,
  onWakeRunner,
  onRefreshExpandedActive,
  onApplicationsLoaded,
  onQueueSavedJobs,
  onRefreshEmailReviews,
  onLoadMoreEmailReviews,
  onResolveEmailReview,
}: AIApplyApplyTabProps) {
  const [checkedIds, setCheckedIds] = useState<Set<string>>(() => new Set());
  const [selectedEmailReviewId, setSelectedEmailReviewId] = useState<string | null>(null);
  const { total: unansweredCount } = useAnswerRequests();

  // Prune selections for runs that left the active queue.
  useEffect(() => {
    const activeIds = new Set(activeRuns.map((r) => r.id));
    setCheckedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (activeIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [activeRuns]);

  useEffect(() => {
    if (selectedEmailReviewId && !emailReviews.some((r) => r.id === selectedEmailReviewId)) {
      setSelectedEmailReviewId(null);
    }
  }, [emailReviews, selectedEmailReviewId]);

  // Power-user keyboard triage: J/K move across queue, X toggles batch checkbox, D switches to Companies.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]')) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          target.closest('[role="dialog"], [role="menu"]'))
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 'd') {
        event.preventDefault();
        onSetStage(stage === 'discover' ? 'inspector' : 'discover');
        return;
      }
      if (stage !== 'inspector' || filteredQueueRuns.length === 0) return;
      if (key === 'j' || key === 'k') {
        event.preventDefault();
        const idx = selectedQueueRun
          ? filteredQueueRuns.findIndex((r) => r.id === selectedQueueRun.id)
          : -1;
        const delta = key === 'j' ? 1 : -1;
        const nextIndex =
          idx === -1 ? 0 : (idx + delta + filteredQueueRuns.length) % filteredQueueRuns.length;
        const nextRun = filteredQueueRuns[nextIndex];
        if (nextRun) {
          setSelectedEmailReviewId(null);
          onSelectRun(nextRun);
        }
      } else if (key === 'x' && selectedQueueRun) {
        event.preventDefault();
        setCheckedIds((prev) => {
          const next = new Set(prev);
          if (next.has(selectedQueueRun.id)) next.delete(selectedQueueRun.id);
          else next.add(selectedQueueRun.id);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [filteredQueueRuns, onSelectRun, onSetStage, selectedQueueRun, stage]);

  const handleToggleCheck = (id: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBulkRunAction = (action: AIApplyBatchAction, ids: string[]) => {
    void onBatchAction(action, ids).then((ok) => {
      if (ok) setCheckedIds(new Set());
    });
  };

  const handlePickRun = (run: AIApplyRun) => {
    const pick = () => {
      setSelectedEmailReviewId(null);
      onSelectRun(run);
    };
    // The run behind an open email is already the page's own, so the page would not ask.
    if (selectedEmailReviewId) leaveUnsaved(pick);
    else pick();
  };

  const handlePickEmailReview = (review: EmailApplyReview) =>
    leaveUnsaved(() => {
      setSelectedEmailReviewId(review.id);
      onSetStage('inspector', onRevealStage);
    });

  const showInlineControls = controlsOpen && columns === 3;
  const showDrawerControls = controlsOpen && columns < 3;

  const controlsNode = (
    <AIApplyControlRail
      overview={overview}
      bridgeState={bridgeState}
      busy={busy !== null}
      onSettings={onUpdateSettings}
      onToggleBrowserRunner={onToggleBrowserRunner}
      onOpenPreflight={onOpenPreflight}
      onOpenSetup={onOpenSetup}
      className={showDrawerControls ? '!max-h-none !border-l-0' : undefined}
    />
  );

  const stageTabs: { id: CockpitStage; label: string; icon: typeof LayersIcon }[] = [
    { id: 'inspector', label: 'Inspector', icon: LayersIcon },
    { id: 'discover', label: 'Companies', icon: SparklesIcon },
    { id: 'saved', label: 'Saved jobs', icon: BookmarkIcon },
  ];

  return (
    <div
      id="ai-apply-panel-apply"
      role="tabpanel"
      aria-labelledby="ai-apply-tab-apply"
      className="min-w-0"
    >
      <div
        className="ai-cockpit"
        data-columns={columns}
        data-controls-open={showInlineControls ? 'true' : 'false'}
      >
        <AIApplyQueueRail
          runs={filteredQueueRuns}
          allActiveCount={activeRuns.length}
          activeTotal={activeTotal}
          emailReviews={emailReviews}
          selectedRunId={selectedQueueRun?.id ?? null}
          selectedEmailReviewId={selectedEmailReviewId}
          filter={runStatusFilter}
          busy={busy}
          now={now}
          activeLimit={activeLimit}
          activeBusy={activeBusy}
          activeError={activeError}
          maxVisibleActive={MAX_VISIBLE_ACTIVE}
          activePageSize={ACTIVE_PAGE_SIZE}
          checkedIds={checkedIds}
          onToggleCheck={handleToggleCheck}
          onSelectAllChecked={(ids) => setCheckedIds(new Set(ids))}
          onClearChecked={() => setCheckedIds(new Set())}
          onBatchAction={handleBulkRunAction}
          onPrioritizeRun={onPrioritizeRun}
          onSetFilter={onSetRunStatusFilter}
          onSelectRun={handlePickRun}
          onSelectEmailReview={handlePickEmailReview}
          onRunAction={onRunAction}
          onViewProof={onViewProof}
          hasHistory={overview.runs.length > 0}
          onOpenActivity={onOpenActivity}
          onLoadMore={(limit) => void onRefreshExpandedActive(limit)}
          onRetryActive={() => void onRefreshExpandedActive(activeRequestedLimit.current)}
        />

        <div ref={stageRef} className="ai-stage">
          <div className="ai-stage__bar">
            <JobsSegmented
              label="Workspace canvas"
              size="sm"
              value={stage}
              options={stageTabs}
              onChange={(next) => onSetStage(next)}
            />

            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              {unansweredCount > 0 ? (
                <Link
                  to={APPLY_CARDS.answers.to}
                  className="inline-flex items-center gap-1 rounded bg-warnbg px-2 py-0.5 font-medium text-warn hover:underline"
                >
                  <BookOpenIcon className="size-3" aria-hidden />
                  {unansweredCount} unanswered {unansweredCount === 1 ? 'question' : 'questions'}
                </Link>
              ) : null}
              <span className="hidden font-mono text-[12px] text-ink3 sm:inline">
                {stage === 'discover'
                  ? 'Open a careers page to check openings'
                  : stage === 'saved'
                    ? 'Batch queue up to 25 roles'
                    : selectedQueueRun
                      ? `Run ${selectedQueueRun.id.slice(0, 8)}`
                      : null}
              </span>
            </div>
          </div>

          <div className="ai-stage__body">
            {stage === 'inspector' ? (
              selectedEmailReviewId ? (
                <div className="p-3">
                  <AIApplyEmailReviews
                    reviews={emailReviews}
                    selectedId={selectedEmailReviewId}
                    hasMore={emailReviewHasMore}
                    error={emailReviewError}
                    moreError={emailReviewMoreError}
                    busy={busy}
                    refreshing={emailReviewLoading}
                    loadingMore={emailReviewLoadingMore}
                    onRefresh={onRefreshEmailReviews}
                    onLoadMore={onLoadMoreEmailReviews}
                    onResolve={onResolveEmailReview}
                  />
                </div>
              ) : selectedQueueRun ? (
                <AIApplyRunInspector
                  run={selectedQueueRun}
                  accounts={overview.accounts}
                  busy={busy}
                  now={now}
                  onAction={onRunAction}
                  onPrioritize={onPrioritizeRun}
                  onFocusTab={onFocusRunTab}
                  onOpenSetup={onOpenSetup}
                  onAccountsChanged={onReloadOverview}
                  onAnswerSaved={onAnswerSaved}
                  onViewProof={onViewProof}
                  onAllowConsents={onAllowConsents}
                  onRunApproved={() => void onWakeRunner()}
                />
              ) : (
                <div className="flex flex-col items-start gap-4 p-5 sm:p-6">
                  <div>
                    <h3 className="text-base font-semibold text-ink">
                      {overview.runs.length === 0
                        ? 'No applications queued yet'
                        : 'No active runs waiting right now'}
                    </h3>
                    <p className="mt-1 text-[13px] text-ink3">
                      Choose a saved role or find a company to review its openings.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      tabIndex={0}
                      type="button"
                      className={APPLY_BTN_PRIMARY}
                      onClick={() => onSetStage('discover')}
                    >
                      <SparklesIcon className="size-3.5" aria-hidden />
                      Find companies
                    </button>
                    <button
                      tabIndex={0}
                      type="button"
                      className={APPLY_BTN_SECONDARY}
                      onClick={() => onSetStage('saved')}
                    >
                      <BookmarkIcon className="size-3.5" aria-hidden />
                      Add from saved jobs
                    </button>
                    <button
                      type="button"
                      tabIndex={0}
                      onClick={onOpenPreflight}
                      className="inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-ink2 hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
                    >
                      Check setup
                    </button>
                  </div>
                  <nav
                    aria-label="Get started with AI Apply"
                    className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[12px] font-medium text-ink2"
                  >
                    <Link to={APPLY_CARDS.extension.to} className="hover:text-ink hover:underline">
                      Set up extension
                    </Link>
                    <Link to={JOBS_PATHS.search} className="hover:text-ink hover:underline">
                      Find jobs
                    </Link>
                    <Link to={APPLY_CARDS.answers.to} className="hover:text-ink hover:underline">
                      Sample answers
                    </Link>
                    <Link
                      to={JOBS_PATHS.applyCoverLetters}
                      className="hover:text-ink hover:underline"
                    >
                      Sample letters
                    </Link>
                  </nav>
                </div>
              )
            ) : null}

            {stage === 'discover' ? (
              <section
                ref={discoveryRef}
                aria-label="Find companies"
                className="min-w-0 p-3 sm:p-4"
              >
                <DiscoveryPanel />
              </section>
            ) : null}

            {stage === 'saved' ? (
              <section
                ref={queueBuilderRef}
                aria-labelledby="ai-apply-add-saved"
                className="flex min-w-0 flex-col gap-2.5 p-3 sm:p-4"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 id="ai-apply-add-saved" className="text-[13px] font-semibold text-ink">
                    Add from saved jobs
                  </h2>
                  <p className="text-[12px] text-ink3">
                    Select the roles you want to queue. Saving a role alone sends nothing.
                  </p>
                </div>
                <AIApplyReadyCard
                  openRuns={overview.runs}
                  openRunCount={activeTotal}
                  submittedTotal={overview.counts.submitted ?? 0}
                  busy={busy !== null}
                  enabled={overview.settings.enabled}
                  searchInputRef={readySearchRef}
                  onApplicationsLoaded={onApplicationsLoaded}
                  onQueue={onQueueSavedJobs}
                />
              </section>
            ) : null}
          </div>

          <ErrorBoundary>
            <AIApplyLiveCockpit
              activeRun={cockpitRun}
              queuedCount={queuedCount}
              isEngineActive={overview.settings.enabled}
              onToggleEngine={(enabled) => onUpdateSettings({ enabled })}
              onEnableRunner={() => onToggleBrowserRunner(true)}
              onRunNow={onRunNow}
              toggleId={ENGINE_TOGGLE_ID}
              busy={busy !== null}
            />
          </ErrorBoundary>
        </div>

        {showInlineControls ? controlsNode : null}
      </div>

      {showDrawerControls ? (
        <SideSheet
          title="AI Apply controls"
          subtitle="Guardrails, pacing and readiness"
          onClose={onCloseControlsDrawer}
        >
          {controlsNode}
        </SideSheet>
      ) : null}
    </div>
  );
}
