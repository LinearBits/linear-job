import type { MutableRefObject, RefObject } from 'react';
import { ArrowDown, Loader2 } from 'lucide-react';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { APPLY_BTN_SOFT } from '../applyUi';
import type { AIApplyOverview, AIApplyRun, AIApplySettingsPatch } from './aiApplyApi';
import { RunsCard, RunsSplit } from './AIApplyActivity';
import { AIApplyAnswerNudge, AIApplyModeBanner } from './AIApplyGuidance';
import { AIApplyLiveCockpit } from './AIApplyLiveCockpit';
import { AIApplyOverviewTiles } from './AIApplyOverviewTiles';
import { AIApplyReadyCard } from './AIApplyReadyCard';
import { AIApplyRunInspector } from './AIApplyRunInspector';
import { MatchDeckPanel } from './AIApplySubpanels';
import { ACTIVE_PAGE_SIZE, ENGINE_TOGGLE_ID, MAX_VISIBLE_ACTIVE } from './useAIApplyData';

interface AIApplyApplyTabProps {
  overview: AIApplyOverview;
  cockpitRun: AIApplyRun | null;
  queuedCount: number;
  activeTotal: number;
  submittedCount: number;
  needsUserCount: number;
  busy: string | null;
  now: number;
  quickReviewRef: RefObject<HTMLElement | null>;
  runsRef: RefObject<HTMLSpanElement | null>;
  queueBuilderRef: RefObject<HTMLDivElement | null>;
  readySearchRef: RefObject<HTMLInputElement | null>;
  filteredQueueRuns: AIApplyRun[];
  activeRuns: AIApplyRun[];
  applicationById: Map<string, Application>;
  selectedQueueRun: AIApplyRun | null;
  showQueueInspector: boolean;
  runStatusFilter: 'all' | 'queued' | 'needs_user' | 'running';
  activeLimit: number;
  activeBusy: boolean;
  activeError: string;
  activeRequestedLimit: MutableRefObject<number>;
  onUpdateSettings: (patch: AIApplySettingsPatch) => void;
  onToggleBrowserRunner: (enabled: boolean) => void;
  onRunNow: () => void;
  onOpenActivity: () => void;
  onOpenSetup: () => void;
  onOpenAutomation: () => void;
  onOpenQueueBuilder: () => void;
  onOpenEngineSwitch: () => void;
  onFocusNeedsUser: () => void;
  onSetRunStatusFilter: (status: 'all' | 'queued' | 'needs_user' | 'running') => void;
  onSelectRun: (run: AIApplyRun) => void;
  onViewProof: (run: AIApplyRun) => void;
  onRunAction: (
    run: AIApplyRun,
    action: 'cancel' | 'retry' | 'complete',
    confirm?: boolean,
  ) => void;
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
}

/** Primary Apply tab: live cockpit, Quick review deck, active queue split, and saved jobs queue. */
export function AIApplyApplyTab({
  overview,
  cockpitRun,
  queuedCount,
  activeTotal,
  submittedCount,
  needsUserCount,
  busy,
  now,
  quickReviewRef,
  runsRef,
  queueBuilderRef,
  readySearchRef,
  filteredQueueRuns,
  activeRuns,
  applicationById,
  selectedQueueRun,
  showQueueInspector,
  runStatusFilter,
  activeLimit,
  activeBusy,
  activeError,
  activeRequestedLimit,
  onUpdateSettings,
  onToggleBrowserRunner,
  onRunNow,
  onOpenActivity,
  onOpenSetup,
  onOpenAutomation,
  onOpenQueueBuilder,
  onOpenEngineSwitch,
  onFocusNeedsUser,
  onSetRunStatusFilter,
  onSelectRun,
  onViewProof,
  onRunAction,
  onFocusRunTab,
  onReloadOverview,
  onAllowConsents,
  onAnswerSaved,
  onWakeRunner,
  onRefreshExpandedActive,
  onApplicationsLoaded,
  onQueueSavedJobs,
}: AIApplyApplyTabProps) {
  return (
    <div
      id="ai-apply-panel-apply"
      role="tabpanel"
      aria-labelledby="ai-apply-tab-apply"
      className="flex min-w-0 flex-col gap-3"
    >
      <div className="jobs-ai-overview">
        <AIApplyLiveCockpit
          activeRun={cockpitRun}
          queuedCount={queuedCount}
          isEngineActive={overview.settings.enabled}
          mode={overview.settings.mode}
          onToggleEngine={(enabled) => onUpdateSettings({ enabled })}
          onEnableRunner={() => onToggleBrowserRunner(true)}
          onRunNow={onRunNow}
          toggleId={ENGINE_TOGGLE_ID}
          busy={busy !== null}
        />
        <AIApplyOverviewTiles
          overview={overview}
          activeTotal={activeTotal}
          onOpenSubmitted={onOpenActivity}
          onOpenInProgress={() => {
            onSetRunStatusFilter('all');
            if (needsUserCount > 0) onFocusNeedsUser();
            runsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
        />
      </div>
      <AIApplyModeBanner
        settings={overview.settings}
        submitted={submittedCount}
        onOpenActivity={onOpenActivity}
        onOpenSetup={onOpenAutomation}
      />
      <AIApplyAnswerNudge />

      <section
        ref={quickReviewRef}
        aria-labelledby="ai-apply-quick-review"
        className="jobs-card flex min-w-0 scroll-mt-3 flex-col gap-3 p-3 sm:p-4"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <h2
            id="ai-apply-quick-review"
            className="text-[length:var(--fs-sm)] font-semibold tracking-[-0.01em] text-ink"
          >
            Quick review
          </h2>
          <p className="hidden text-[12px] text-ink3 sm:block">
            Apply with → · decline with ← · skip with S
          </p>
        </div>
        <MatchDeckPanel
          engineOn={overview.settings.enabled}
          onApplied={() => {
            void onWakeRunner();
            onReloadOverview();
          }}
          onOpenSetup={onOpenSetup}
          onOpenEngineSwitch={onOpenEngineSwitch}
        />
      </section>

      {/* Where "In progress" scrolls to; the list's own frame keeps its layout. */}
      <span ref={runsRef} aria-hidden className="-mb-3 block scroll-mt-3" />
      <RunsSplit
        list={
          <>
            <RunsCard
              runs={filteredQueueRuns}
              applicationById={applicationById}
              busy={busy}
              showStartGuide={overview.runs.length === 0}
              title="Current applications"
              showTitle
              selectedRunId={selectedQueueRun?.id ?? null}
              onSelectRun={onSelectRun}
              onViewProof={onViewProof}
              headerActions={
                <>
                  {runStatusFilter !== 'all' ? (
                    <button
                      type="button"
                      className={APPLY_BTN_SOFT}
                      onClick={() => onSetRunStatusFilter('all')}
                    >
                      Show all ({activeRuns.length})
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[12px] font-medium text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
                    onClick={onOpenQueueBuilder}
                  >
                    Add jobs
                    <ArrowDown className="size-3.5" aria-hidden />
                  </button>
                </>
              }
              emptyContent={
                runStatusFilter !== 'all' && activeRuns.length > 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-3 text-[length:var(--fs-xs)] text-ink3">
                    <span>No active runs match this filter.</span>
                    <button
                      type="button"
                      className={APPLY_BTN_SOFT}
                      onClick={() => onSetRunStatusFilter('all')}
                    >
                      Show all ({activeRuns.length})
                    </button>
                  </div>
                ) : overview.runs.length > 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-3 text-[length:var(--fs-xs)] text-ink3">
                    <span>No applications need attention right now.</span>
                    <button type="button" className={APPLY_BTN_SOFT} onClick={onOpenActivity}>
                      View activity
                    </button>
                  </div>
                ) : undefined
              }
              onAction={onRunAction}
            />
            {activeTotal > activeRuns.length || activeLimit > 100 || activeError ? (
              <div className="flex flex-wrap items-center gap-2 border-t border-[var(--jobs-hairline)] px-3 py-2 text-[12px] text-ink3">
                <span className="min-w-0 flex-1">
                  Showing {activeRuns.length} of {activeTotal} active applications.
                  {activeLimit > 100 ? ' Older items refresh every 45 seconds.' : ''}
                </span>
                {activeError ? (
                  <span role="alert" className="text-bad">
                    {activeError}
                  </span>
                ) : null}
                {activeError ? (
                  <button
                    type="button"
                    className={APPLY_BTN_SOFT}
                    disabled={activeBusy}
                    onClick={() => void onRefreshExpandedActive(activeRequestedLimit.current)}
                  >
                    Retry
                  </button>
                ) : activeTotal > activeRuns.length && activeLimit < MAX_VISIBLE_ACTIVE ? (
                  <button
                    type="button"
                    className={APPLY_BTN_SOFT}
                    aria-label="Load 50 more active applications"
                    disabled={activeBusy}
                    onClick={() =>
                      void onRefreshExpandedActive(
                        Math.min(activeLimit + ACTIVE_PAGE_SIZE, MAX_VISIBLE_ACTIVE),
                      )
                    }
                  >
                    {activeBusy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
                    Load 50 more
                  </button>
                ) : null}
              </div>
            ) : null}
          </>
        }
        inspector={
          showQueueInspector && selectedQueueRun ? (
            <AIApplyRunInspector
              run={selectedQueueRun}
              accounts={overview.accounts}
              busy={busy}
              now={now}
              onAction={onRunAction}
              onFocusTab={onFocusRunTab}
              onOpenSetup={onOpenSetup}
              onAccountsChanged={onReloadOverview}
              onAnswerSaved={onAnswerSaved}
              onViewProof={onViewProof}
              onAllowConsents={onAllowConsents}
              onRunApproved={() => void onWakeRunner()}
            />
          ) : null
        }
      />

      <section
        ref={queueBuilderRef}
        aria-labelledby="ai-apply-add-saved"
        className="jobs-card flex min-w-0 scroll-mt-3 flex-col gap-2.5 p-3"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <h2
            id="ai-apply-add-saved"
            className="text-[length:var(--fs-xs)] font-semibold tracking-[-0.01em] text-ink"
          >
            Add from saved jobs
          </h2>
          <p className="text-[12px] text-ink3">Jobs you saved go straight to the queue.</p>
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
    </div>
  );
}
