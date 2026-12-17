import './ai-apply-cockpit.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useAuthOptional } from '@/platform/session/authContext';
import { Loader2 } from 'lucide-react';
import { confirmLeaveUnsaved } from '@jobs/hooks/useUnsavedEdits';
import { useEntitlements } from '@/hooks/useEntitlements';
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
import { ACTIVITY_FILTER_PARAMS, AI_APPLY_OWN_REWRITE, STATUS_COPY } from './aiApplyHelpers';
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
import { ENGINE_TOGGLE_ID, tabFromUrl, useAIApplyData, type AIApplyTab } from './useAIApplyData';
import { useAIApplyActions } from './useAIApplyActions';

/**
 * Auto-apply › AI Apply: unified power-user cockpit with persistent queue rail,
 * focused center stage (Inspector / Match deck / Saved jobs), live terminal stream,
 * and persistent right control & readiness rail.
 */
export function AIApplyPage() {
  const { can } = useEntitlements();
  const auth = useAuthOptional();
  const accountKey = `${auth?.identityEpoch ?? 0}:${auth?.profile?.id ?? 'guest'}`;
  if (!can('auto_apply')) {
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
  const [tab, setTab] = useState<AIApplyTab>(() => tabFromUrl(viewParam));
  const [stage, setStage] = useState<CockpitStage>(() => (viewParam === 'deck' ? 'deck' : 'inspector'));
  const tabRef = useRef(tab);
  tabRef.current = tab;

  useEffect(() => {
    const fromUrl = tabFromUrl(viewParam);
    if (fromUrl !== tabRef.current) setTab(fromUrl);
    if (viewParam === 'deck') setStage('deck');
  }, [viewParam, runParam]);

  useEffect(() => {
    const wantView = tab === 'apply' ? null : tab;
    const strayFilters =
      tab !== 'activity' && ACTIVITY_FILTER_PARAMS.some((key) => searchParams.has(key));
    if (viewParam === wantView && !strayFilters) return;
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (tab === 'apply') next.delete('view');
        else next.set('view', tab);
        if (tab !== 'activity') for (const key of ACTIVITY_FILTER_PARAMS) next.delete(key);
        return next;
      },
      { replace: true, state: AI_APPLY_OWN_REWRITE },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const [applicationById, setApplicationById] = useState<Map<string, Application>>(() => new Map());
  const [runStatusFilter, setRunStatusFilter] = useState<
    'all' | 'queued' | 'needs_user' | 'running'
  >('all');
  const [selectedRunId, setSelectedRunId] = useState<string | null>(runParam);
  const location = useLocation();
  const ownRewrite =
    (location.state as typeof AI_APPLY_OWN_REWRITE | null)?.aiApplyRewrite === true;
  useEffect(() => {
    if (runParam && !ownRewrite) {
      setSelectedRunId(runParam);
      setStage('inspector');
    }
  }, [location.key, ownRewrite, runParam]);

  const handleApplicationsLoaded = useCallback((apps: Application[]) => {
    if (apps.length === 0) return;
    setApplicationById((prev) => {
      const next = new Map(prev);
      for (const app of apps) next.set(app.id, app);
      return next;
    });
  }, []);

  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1024px)').matches
      : true,
  );
  const [isWideDesktop, setIsWideDesktop] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1280px)').matches
      : true,
  );
  const [controlsOpen, setControlsOpen] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1280px)').matches
      : true,
  );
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
  const quickReviewRef = useRef<HTMLElement>(null);
  const bridge = useCompanionBridge();

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mqDesk = window.matchMedia('(min-width: 1024px)');
    const mqWide = window.matchMedia('(min-width: 1280px)');
    const sync = () => {
      setIsDesktop(mqDesk.matches);
      setIsWideDesktop(mqWide.matches);
      if (mqDesk.matches) setMobileInspectorOpen(false);
    };
    sync();
    mqDesk.addEventListener('change', sync);
    mqWide.addEventListener('change', sync);
    return () => {
      mqDesk.removeEventListener('change', sync);
      mqWide.removeEventListener('change', sync);
    };
  }, []);

  const {
    overview,
    setOverview,
    error,
    lastSyncAt,
    liveError,
    historyBusy,
    historyError,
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
  } = useAIApplyData(tab);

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
    handleAutopick,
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

  const simulatorCandidates = useMemo(() => {
    const out: Array<{
      jobId?: string | undefined;
      applicationId?: string | undefined;
      title: string;
      company: string;
    }> = [];
    const seen = new Set<string>();
    for (const run of activityRuns) {
      const key = `${run.jobId || ''}:${run.applicationId}`;
      if ((!run.jobId && !run.applicationId) || seen.has(key)) continue;
      seen.add(key);
      out.push({
        jobId: run.jobId || undefined,
        applicationId: run.applicationId,
        title: run.jobTitle || 'Role Application',
        company: run.jobCompany || 'Employer',
      });
    }
    return out;
  }, [activityRuns]);

  const handleSelectRun = useCallback(
    (run: AIApplyRun) => {
      setSelectedRunId(run.id);
      if (tabRef.current === 'activity' && !isDesktop) setMobileInspectorOpen(true);
    },
    [isDesktop],
  );

  const focusNeedsUser = useCallback(() => {
    setTab('apply');
    setStage('inspector');
    if (firstBlockerRun) {
      setSelectedRunId(firstBlockerRun.id);
    }
  }, [firstBlockerRun]);

  const handleOpenEngineSwitch = useCallback(() => {
    if (tabRef.current !== 'apply' && !confirmLeaveUnsaved()) return;
    setTab('apply');
    window.requestAnimationFrame(() => {
      const toggle = document.getElementById(ENGINE_TOGGLE_ID);
      toggle?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      toggle?.focus({ preventScroll: true });
    });
  }, []);

  const handleOpenAutomation = useCallback(() => {
    if (tabRef.current !== 'setup' && !confirmLeaveUnsaved()) return;
    setTab('setup');
    window.requestAnimationFrame(() =>
      document.getElementById('automation')?.scrollIntoView({ block: 'start' }),
    );
  }, []);

  const viewProof = useCallback((run: AIApplyRun) => setProofRunId(run.id), []);

  const filteredQueueRuns = useMemo(() => {
    if (runStatusFilter === 'all') return activeRuns;
    return activeRuns.filter((run) => run.status === runStatusFilter);
  }, [activeRuns, runStatusFilter]);

  const dockRun = tab === 'activity' ? selectedActivityRun : null;

  useRegisterStudioInspector(
    dockInspector && overview && dockRun
      ? {
          id: `run:${dockRun.id}`,
          title: dockRun.jobTitle || 'AI Apply run',
          subtitle: dockRun.jobCompany || undefined,
          badge: STATUS_COPY[dockRun.status]?.label ?? dockRun.status,
          revision: `${dockRun.id}:${dockRun.status}:${dockRun.updatedAt}:${dockRun.steps.length}:${busy ?? ''}`,
          onClear: () => setSelectedRunId(null),
          render: () => (
            <AIApplyRunInspector
              run={dockRun}
              accounts={overview.accounts}
              busy={busy}
              now={now}
              onAction={handleRunAction}
              onPrioritize={handlePrioritizeRun}
              onFocusTab={handleFocusRunTab}
              onOpenSetup={() => setTab('setup')}
              onAccountsChanged={() => void load()}
              onViewProof={viewProof}
              onAllowConsents={handleAllowConsents}
              onAnswerSaved={answerSaved}
              onRunApproved={wakeExtensionRunner}
            />
          ),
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
        <Loader2 className="h-5 w-5 animate-spin" aria-label="Loading AI Apply" />
      </div>
    );
  }

  const mobileSheetRun = tab === 'activity' ? selectedActivityRun : null;
  const queuedCount = overview.counts.queued ?? 0;

  const chooseTab = (next: AIApplyTab) => {
    if (next !== tab && !confirmLeaveUnsaved()) return false;
    setTab(next);
    return true;
  };

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <AIApplyCommandHeader
        overview={overview}
        cockpitRun={cockpitRun}
        activeRuns={activeRuns}
        active={active}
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
        onChooseTab={chooseTab}
        onFocusNeedsUser={focusNeedsUser}
        onSetRunStatusFilter={setRunStatusFilter}
        onOpenPreflight={() => setPreflightOpen(true)}
        onOpenSimulator={setSimulatorTarget}
        onRefresh={() => void load()}
        onUpdateSettings={updateSettings}
        onToggleBrowserRunner={handleToggleBrowserRunner}
        onOpenAutomation={handleOpenAutomation}
        onAutopick={handleAutopick}
      />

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
          isWideDesktop={isWideDesktop}
          quickReviewRef={quickReviewRef}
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
          onSetStage={setStage}
          onCloseControlsDrawer={() => setControlsOpen(false)}
          onUpdateSettings={updateSettings}
          onToggleBrowserRunner={handleToggleBrowserRunner}
          onRunNow={() => void act('run-now', async () => { await bridge.runAiApplyNow(); return 'Asked the extension to start the next application now.'; })}
          onOpenPreflight={() => setPreflightOpen(true)}
          onOpenSetup={() => setTab('setup')}
          onOpenActivity={() => setTab('activity')}
          onOpenEngineSwitch={handleOpenEngineSwitch}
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
            hasActivity={completedTotal > 0 || activityRuns.length > 0 || emailReviews.length > 0}
            refreshKey={`${completedTotal}:${overview.counts.queued ?? 0}:${overview.counts.running ?? 0}:${overview.counts.needs_user ?? 0}:${overview.counts.submitted ?? 0}:${overview.counts.failed ?? 0}:${overview.counts.canceled ?? 0}:${emailReviews.length}`}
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
            selectedRunId={selectedActivityRun?.id ?? null}
            onSelectRun={handleSelectRun}
            onViewProof={viewProof}
            renderInspector={
              dockInspector
                ? undefined
                : (activeRun) => (
                    <AIApplyRunInspector
                      run={activeRun}
                      accounts={overview.accounts}
                      busy={busy}
                      now={now}
                      onAction={handleRunAction}
                      onPrioritize={handlePrioritizeRun}
                      onFocusTab={handleFocusRunTab}
                      onOpenSetup={() => setTab('setup')}
                      onAccountsChanged={() => void load()}
                      onAnswerSaved={answerSaved}
                      onViewProof={viewProof}
                      onAllowConsents={handleAllowConsents}
                      onRunApproved={wakeExtensionRunner}
                    />
                  )
            }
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
        mobileSheetRun={mobileSheetRun}
        mobileInspectorOpen={mobileInspectorOpen}
        isDesktop={isDesktop}
        preflightOpen={preflightOpen}
        simulatorTarget={simulatorTarget}
        simulatorCandidates={simulatorCandidates}
        proofRunId={proofRunId}
        onCloseMobileInspector={() => setMobileInspectorOpen(false)}
        onAction={handleRunAction}
        onFocusTab={handleFocusRunTab}
        onOpenSetupFromSheet={() => {
          setMobileInspectorOpen(false);
          setTab('setup');
        }}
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
