import './ai-apply-cockpit.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useAuthOptional } from '@/platform/session/authContext';
import { Loader2Icon } from 'lucide-react';
import { useAiApplyPlan } from '@jobs/hooks/useAiApplyPlan';
import { leaveUnsaved } from '@jobs/hooks/useUnsavedEdits';
import { useEntitlements } from '@/shell/jobsHostSeam';
import { startCompanionRunner } from '@jobs/shell/hub/shared/companionConnectionIssue';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import {
  useJobsStudioOptional,
  useRegisterStudioInspector,
  useStudioDockInline,
} from '@jobs/shell/studio/JobsStudioContext';
import { ApplyErrorNotice } from '../applyUi';
import { ApplySettingsPage } from '../ApplySettingsPage';
import type { AIApplyRun } from './aiApplyApi';
import { ActivityWorkbench } from './AIApplyActivity';
import { AIApplyAnalyticsStrip } from './AIApplyAnalyticsStrip';
import {
  ACTIVITY_FILTER_PARAMS,
  AI_APPLY_OWN_REWRITE,
  STATUS_COPY,
  aiApplyCountsKey,
} from './aiApplyHelpers';
import { AIApplyApplyTab, type CockpitStage } from './AIApplyApplyTab';
import { AIApplyCommandHeader } from './AIApplyCommandHeader';
import { AIApplyAutomationSection } from './AIApplyControlCard';
import { AIApplyEmailReviews } from './AIApplyEmailReviews';
import { AIApplyFlashBanner } from './AIApplyFlashBanner';
import { AIApplyOverlays } from './AIApplyOverlays';
import { AIApplyRunInspector } from './AIApplyRunInspector';
import { AIApplySetupPanel } from './AIApplySetupPanel';
import { ATSHealthStrip } from './ATSHealthStrip';
import { AIApplyGatedWorkspace, useEmailApplyReviews } from './AIApplySubpanels';
import { simulatorCandidatesFrom } from './simulatorCandidates';
import { tabFromUrl, useAIApplyData, type AIApplyTab } from './useAIApplyData';
import { useAIApplyActions } from './useAIApplyActions';
import { useAIApplyColumns } from './useAIApplyColumns';

export function AIApplyPage() {
  const { can } = useEntitlements();
  const auth = useAuthOptional();
  const accountKey = `${auth?.identityEpoch ?? 0}:${auth?.profile?.id ?? 'guest'}`;
  const plan = useAiApplyPlan(can);
  if (plan === 'checking') {
    return <Loader2Icon className="size-5 animate-spin" aria-label="Checking AI Apply access" />;
  }
  if (plan !== 'granted') {
    return (
      <AIApplyGatedWorkspace key={accountKey} signedIn={!!auth?.profile && !auth.isAnonymous} />
    );
  }
  return <AIApplyWorkspace key={accountKey} />;
}

function AIApplyWorkspace() {
  const [searchParams, setSearchParams] = useSearchParams();
  const studio = useJobsStudioOptional();
  const roomy = useStudioDockInline();
  const dockInspector = Boolean(studio && roomy && studio.prefs.rightOpen);
  const viewParam = searchParams.get('view');
  const runParam = searchParams.get('run');
  const tab = tabFromUrl(viewParam);
  const stage: CockpitStage =
    viewParam === 'saved'
      ? 'saved'
      : viewParam === 'deck' || viewParam === 'discover'
        ? 'discover'
        : 'inspector';
  const location = useLocation();
  const ownRewrite =
    (location.state as typeof AI_APPLY_OWN_REWRITE | null)?.aiApplyRewrite === true;

  const updateViewParams = useCallback(
    (nextTab: AIApplyTab, nextStage: CockpitStage) => {
      const wantView =
        nextTab === 'apply' ? (nextStage === 'inspector' ? null : nextStage) : nextTab;
      const strayFilters =
        nextTab !== 'activity' && ACTIVITY_FILTER_PARAMS.some((key) => searchParams.has(key));
      if (viewParam === wantView && !strayFilters) return;
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (wantView === null) next.delete('view');
          else next.set('view', wantView);
          if (nextTab !== 'activity') for (const key of ACTIVITY_FILTER_PARAMS) next.delete(key);
          return next;
        },
        { replace: true, state: AI_APPLY_OWN_REWRITE },
      );
    },
    [searchParams, setSearchParams, viewParam],
  );

  useEffect(() => {
    if (tab === 'activity') return;
    if (ACTIVITY_FILTER_PARAMS.some((key) => searchParams.has(key))) {
      updateViewParams(tab, stage);
    }
  }, [searchParams, stage, tab, updateViewParams]);

  const [applicationById, setApplicationById] = useState<Map<string, Application>>(() => new Map());
  const [runStatusFilter, setRunStatusFilter] = useState<
    'all' | 'queued' | 'needs_user' | 'running'
  >('all');
  const [selectedRunId, setSelectedRunId] = useState<string | null>(runParam);
  useEffect(() => {
    if (runParam && !ownRewrite) {
      setSelectedRunId(runParam);
      if (viewParam === 'activity') setMobileInspectorOpen(true);
    }
  }, [location.key, ownRewrite, runParam, viewParam]);

  const handleApplicationsLoaded = useCallback((apps: Application[]) => {
    if (apps.length === 0) return;
    setApplicationById((prev) => {
      const next = new Map(prev);
      for (const app of apps) next.set(app.id, app);
      return next;
    });
  }, []);

  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const { columns, pageRef } = useAIApplyColumns();
  const sideBySide = columns > 1;
  const [controlsOpen, setControlsOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [preflightOpen, setPreflightOpen] = useState(false);
  const [simulatorTarget, setSimulatorTarget] = useState<{
    open: boolean;
    jobId?: string | undefined;
    applicationId?: string | undefined;
  }>({ open: false });
  const [proofRunId, setProofRunId] = useState<string | null>(null);
  const {
    emailReviews,
    emailReviewHasMore,
    emailReviewError,
    emailReviewMoreError,
    emailReviewLoading,
    emailReviewLoadingMore,
    loadEmailReviews,
    loadMoreEmailReviews,
    removeEmailReview,
  } = useEmailApplyReviews(tab !== 'setup');

  const readySearchRef = useRef<HTMLInputElement>(null);
  const queueBuilderRef = useRef<HTMLDivElement>(null);
  const discoveryRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const bridge = useCompanionBridge();

  useEffect(() => {
    if (sideBySide) setMobileInspectorOpen(false);
  }, [sideBySide]);

  const {
    overview,
    setOverview,
    error,
    lastSyncAt,
    liveError,
    historyBusy,
    historyError,
    linkedRunError,
    retryLinkedRun,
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
  } = useAIApplyData(
    tab,
    tab === 'activity' || (tab === 'apply' && selectedRunId === runParam) ? selectedRunId : null,
  );

  const {
    busy,
    flash,
    setFlash,
    act,
    updateSettings,
    wakeExtensionRunner,
    handleRunAction,
    handleBatchAction,
    handlePrioritizeRun,
    handleEmailReview,
    handleFocusRunTab,
    handleToggleBrowserRunner,
    handleAllowConsents,
    answerSaved,
    queueSavedJobs,
    forceReapplySkipped,
  } = useAIApplyActions({
    bridge,
    load,
    setOverview,
    activeLimit,
    refreshExpandedActive,
    removeEmailReview,
    loadEmailReviews,
  });

  useEffect(() => {
    if (!active && !needsAttention) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, [active, needsAttention]);

  const firstBlockerRun = useMemo(
    () => activeRuns.find((run) => run.status === 'needs_user') ?? null,
    [activeRuns],
  );

  const selectedQueueRun = useMemo(() => {
    if (selectedRunId) {
      const exact = activeRuns.find((run) => run.id === selectedRunId);
      if (exact) return exact;
    }
    return (
      activeRuns.find((run) => run.status === 'needs_user') ??
      activeRuns.find((run) => run.status === 'running') ??
      activeRuns[0] ??
      null
    );
  }, [activeRuns, selectedRunId]);

  const selectedActivityRun = useMemo(
    () => (selectedRunId ? (activityRuns.find((run) => run.id === selectedRunId) ?? null) : null),
    [activityRuns, selectedRunId],
  );

  useEffect(() => {
    if (ownRewrite || tab !== 'apply' || stage !== 'inspector') return;
    if (selectedActivityRun?.id === runParam && !activeRuns.includes(selectedActivityRun)) {
      updateViewParams('activity', 'inspector');
      setMobileInspectorOpen(true);
    }
  }, [activeRuns, ownRewrite, runParam, selectedActivityRun, stage, tab, updateViewParams]);

  const simulatorCandidates = useMemo(() => simulatorCandidatesFrom(activityRuns), [activityRuns]);

  const shownRunId = (tab === 'activity' ? selectedActivityRun : selectedQueueRun)?.id;

  /** Asks first when the change would take unsaved edits off the screen. */
  const openView = useCallback(
    (
      nextTab: AIApplyTab,
      {
        stage: nextStage = stage,
        runId,
        then,
      }: { stage?: CockpitStage; runId?: string | undefined; then?: (() => void) | undefined } = {},
    ) => {
      const open = () => {
        updateViewParams(nextTab, nextStage);
        if (runId) setSelectedRunId(runId);
        then?.();
      };
      const sameStage = tab !== 'apply' || nextStage === stage;
      if (nextTab === tab && sameStage && (!runId || runId === shownRunId)) open();
      else leaveUnsaved(open);
    },
    [shownRunId, stage, tab, updateViewParams],
  );

  /** In one column the inspector sits under the queue, so a pick there scrolls to it. */
  const revealStage = useCallback(() => {
    if (sideBySide) return;
    window.requestAnimationFrame(() =>
      stageRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }),
    );
  }, [sideBySide]);

  const handleSelectRun = useCallback(
    (run: AIApplyRun) =>
      openView(tab, {
        stage: tab === 'apply' ? 'inspector' : stage,
        runId: run.id,
        then: () => {
          setMobileInspectorOpen(tab === 'activity' && !sideBySide);
          if (tab === 'apply') revealStage();
        },
      }),
    [openView, revealStage, sideBySide, stage, tab],
  );

  const setApplyStage = (next: CockpitStage, then?: () => void) =>
    openView('apply', { stage: next, then });

  const viewProof = useCallback((run: AIApplyRun) => setProofRunId(run.id), []);

  const filteredQueueRuns = useMemo(() => {
    if (runStatusFilter === 'all') return activeRuns;
    return activeRuns.filter((run) => run.status === runStatusFilter);
  }, [activeRuns, runStatusFilter]);

  const dockRun = tab === 'activity' ? selectedActivityRun : null;

  const renderRunInspector = (run: AIApplyRun | null) => (
    <AIApplyRunInspector
      run={run}
      accounts={overview?.accounts ?? []}
      busy={busy}
      now={now}
      onAction={handleRunAction}
      onPrioritize={handlePrioritizeRun}
      onFocusTab={handleFocusRunTab}
      onOpenSetup={() => openView('setup')}
      onAccountsChanged={() => void load()}
      onViewProof={viewProof}
      onAllowConsents={handleAllowConsents}
      onAnswerSaved={answerSaved}
      onRunApproved={wakeExtensionRunner}
    />
  );

  useRegisterStudioInspector(
    dockInspector && overview && dockRun
      ? {
          id: `run:${dockRun.id}`,
          title: dockRun.jobTitle || 'AI Apply run',
          subtitle: dockRun.jobCompany || undefined,
          badge: STATUS_COPY[dockRun.status]?.label ?? dockRun.status,
          revision: `${dockRun.id}:${dockRun.status}:${dockRun.updatedAt}:${dockRun.steps.length}:${busy ?? ''}`,
          onClear: () => leaveUnsaved(() => setSelectedRunId(null)),
          render: () => renderRunInspector(dockRun),
        }
      : null,
  );

  if (!overview) {
    return error ? (
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
        <ApplyErrorNotice
          title="AI Apply setup is unavailable"
          description={error}
          onRetry={() => void load()}
        />
        <AIApplyGatedWorkspace signedIn showPlanGate={false} />
      </div>
    ) : (
      <div className="flex h-40 items-center justify-center text-ink3">
        <Loader2Icon className="h-5 w-5 animate-spin" aria-label="Loading AI Apply" />
      </div>
    );
  }

  const queuedCount = overview.counts.queued ?? 0;

  return (
    <div ref={pageRef} className="flex min-w-0 flex-col gap-2.5">
      <AIApplyCommandHeader
        overview={overview}
        cockpitRun={cockpitRun}
        activeRuns={activeRuns}
        liveError={liveError}
        queueCapacity={queueCapacity}
        lastSyncAt={lastSyncAt}
        bridgeState={bridge.state}
        busy={busy}
        tab={tab}
        runStatusFilter={runStatusFilter}
        firstBlockerRun={firstBlockerRun}
        emailReviewCount={emailReviews.length}
        emailReviewHasMore={emailReviewHasMore}
        controlsOpen={controlsOpen}
        onToggleControls={() => setControlsOpen((v) => !v)}
        onChooseTab={(next, then) => openView(next, { then })}
        onFocusNeedsUser={() =>
          openView('apply', {
            stage: 'inspector',
            runId: firstBlockerRun?.id,
            then: revealStage,
          })
        }
        onSetRunStatusFilter={setRunStatusFilter}
        onOpenPreflight={() => setPreflightOpen(true)}
        onOpenSimulator={setSimulatorTarget}
        onRefresh={() => void load()}
        onToggleBrowserRunner={handleToggleBrowserRunner}
        onOpenAutomation={() =>
          openView('setup', {
            then: () =>
              window.requestAnimationFrame(() =>
                document.getElementById('automation')?.scrollIntoView({ block: 'start' }),
              ),
          })
        }
        onChooseSaved={() =>
          setApplyStage('saved', () =>
            window.requestAnimationFrame(() => readySearchRef.current?.focus()),
          )
        }
      />

      {linkedRunError ? (
        <ApplyErrorNotice
          title="Could not open this application"
          description="Check the activity list or retry loading the run."
          onRetry={() => void retryLinkedRun()}
        />
      ) : null}

      {flash ? (
        <AIApplyFlashBanner
          flash={flash}
          busy={busy}
          onDismiss={() => setFlash(null)}
          onUndoRun={(run) => handleRunAction(run, 'retry')}
          onForceReapply={forceReapplySkipped}
        />
      ) : null}

      {error ? (
        <ApplyErrorNotice
          title="Could not refresh AI Apply"
          description={error}
          onRetry={() => void load()}
        />
      ) : null}

      {tab === 'apply' ? (
        <AIApplyApplyTab
          overview={overview}
          bridgeState={bridge.state}
          cockpitRun={cockpitRun}
          queuedCount={queuedCount}
          activeTotal={activeTotal}
          busy={busy}
          now={now}
          stage={stage}
          controlsOpen={controlsOpen}
          columns={columns}
          stageRef={stageRef}
          discoveryRef={discoveryRef}
          queueBuilderRef={queueBuilderRef}
          readySearchRef={readySearchRef}
          filteredQueueRuns={filteredQueueRuns}
          activeRuns={activeRuns}
          selectedQueueRun={selectedQueueRun}
          runStatusFilter={runStatusFilter}
          activeLimit={activeLimit}
          activeBusy={activeBusy}
          activeError={activeError}
          activeRequestedLimit={activeRequestedLimit}
          emailReviews={emailReviews}
          emailReviewHasMore={emailReviewHasMore}
          emailReviewError={emailReviewError}
          emailReviewMoreError={emailReviewMoreError}
          emailReviewLoading={emailReviewLoading}
          emailReviewLoadingMore={emailReviewLoadingMore}
          onSetStage={setApplyStage}
          onRevealStage={revealStage}
          onCloseControlsDrawer={() => setControlsOpen(false)}
          onUpdateSettings={updateSettings}
          onToggleBrowserRunner={handleToggleBrowserRunner}
          onRunNow={() =>
            void act('run-now', async () => {
              await startCompanionRunner(bridge);
              return 'Asked the extension to start the next application now.';
            })
          }
          onOpenPreflight={() => setPreflightOpen(true)}
          onOpenSetup={() => openView('setup')}
          onOpenActivity={() => openView('activity')}
          onSetRunStatusFilter={setRunStatusFilter}
          onSelectRun={handleSelectRun}
          onViewProof={viewProof}
          onRunAction={handleRunAction}
          onBatchAction={handleBatchAction}
          onPrioritizeRun={handlePrioritizeRun}
          onFocusRunTab={handleFocusRunTab}
          onReloadOverview={() => void load()}
          onAllowConsents={handleAllowConsents}
          onAnswerSaved={answerSaved}
          onWakeRunner={wakeExtensionRunner}
          onRefreshExpandedActive={refreshExpandedActive}
          onApplicationsLoaded={handleApplicationsLoaded}
          onQueueSavedJobs={queueSavedJobs}
          onRefreshEmailReviews={() => void loadEmailReviews()}
          onLoadMoreEmailReviews={loadMoreEmailReviews}
          onResolveEmailReview={handleEmailReview}
        />
      ) : null}

      {tab === 'activity' ? (
        <div
          id="ai-apply-panel-activity"
          role="tabpanel"
          aria-labelledby="ai-apply-tab-activity"
          className="flex min-w-0 flex-col gap-3"
        >
          <AIApplyAnalyticsStrip
            hasActivity={activityRuns.length > 0}
            refreshKey={aiApplyCountsKey(overview.counts)}
          />
          <AIApplyEmailReviews
            reviews={emailReviews}
            hasMore={emailReviewHasMore}
            error={emailReviewError}
            moreError={emailReviewMoreError}
            busy={busy}
            refreshing={emailReviewLoading}
            loadingMore={emailReviewLoadingMore}
            onRefresh={() => void loadEmailReviews()}
            onLoadMore={loadMoreEmailReviews}
            onResolve={handleEmailReview}
          />
          <ActivityWorkbench
            runs={activityRuns}
            applicationById={applicationById}
            busy={busy}
            onRefresh={() => void loadActivity()}
            onAction={handleRunAction}
            hasMore={completedTotal > completedLoaded && !historyExhausted}
            loadingMore={historyBusy}
            historyError={historyError}
            onLoadMore={() => void loadHistory()}
            selectedRunId={selectedRunId}
            onSelectRun={handleSelectRun}
            onViewProof={viewProof}
            renderInspector={sideBySide && !dockInspector ? renderRunInspector : undefined}
          />
        </div>
      ) : null}

      {tab === 'setup' ? (
        <div
          id="ai-apply-panel-setup"
          role="tabpanel"
          aria-labelledby="ai-apply-tab-setup"
          className="min-w-0"
        >
          <AIApplySetupPanel
            overview={overview}
            onReload={() => void load()}
            automation={
              <AIApplyAutomationSection
                overview={overview}
                busy={busy}
                onSettings={updateSettings}
              />
            }
            extension={<ApplySettingsPage section="extension" />}
            preferences={<ApplySettingsPage section="preferences" />}
            reliability={<ATSHealthStrip />}
          />
        </div>
      ) : null}

      <AIApplyOverlays
        overview={overview}
        activeRuns={activeRuns}
        busy={busy}
        now={now}
        mobileSheetRun={dockRun}
        mobileInspectorOpen={mobileInspectorOpen}
        isDesktop={sideBySide}
        preflightOpen={preflightOpen}
        simulatorTarget={simulatorTarget}
        simulatorCandidates={simulatorCandidates}
        proofRunId={proofRunId}
        onCloseMobileInspector={() => setMobileInspectorOpen(false)}
        onAction={handleRunAction}
        onFocusTab={handleFocusRunTab}
        onOpenSetupFromSheet={() =>
          openView('setup', { then: () => setMobileInspectorOpen(false) })
        }
        onAccountsChanged={() => void load()}
        onAnswerSaved={answerSaved}
        onViewProof={viewProof}
        onAllowConsents={handleAllowConsents}
        onRunApproved={wakeExtensionRunner}
        onClosePreflight={() => setPreflightOpen(false)}
        onCloseSimulator={() => setSimulatorTarget({ open: false })}
        onCloseProof={() => setProofRunId(null)}
      />
    </div>
  );
}
