import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/platform/session/authContext';
import { useEntitlements } from '@/shell/jobsHostSeam';
import { useAiApplyPlan } from '@jobs/hooks/useAiApplyPlan';
import { useToast } from '@linearbits/shared/ui/toast';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import {
  forgetApplicationDeletedLocally,
  markApplicationDeletedLocally,
} from './applicationEvents';
import { leaveUnsaved } from '@jobs/hooks/useUnsavedEdits';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import { useTabImportFlow } from '@jobs/shell/hub/shared/TabImportDialog';
import { useJobsPrivateSurface } from '@jobs/hooks/useJobsPrivateSurface';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import {
  PIPELINE_STAGES,
  statusLabel,
  type PipelineStageId,
} from '@jobs/shell/hub/applications/pipelineMeta';
import { PIPELINE_FILTER_PARAMS } from './pipelineView';
import { ApplicationDetailPanel, useApplicationDetailPreload } from './ApplicationDetailPanel';
import { parseTableSort, tableSortParam, type TableSort } from './PipelineTable';
import { applicationCompany, applicationTitle } from './applicationText';
import { useApplicationSnooze } from './trackerSnooze';
import type { TrackerSignal } from './TrackerSignalsMenu';
import { usePipelineApplications } from './usePipelineApplications';
import { useApplicationConflictPrompt } from './ApplicationConflictDialog';
import { useTrackerInterviews } from './useTrackerInterviews';
import { useApplicationMail } from './useApplicationMail';
import {
  useJobsStudioOptional,
  useRegisterStudioInspector,
  useStudioDockInline,
} from '@jobs/shell/studio/JobsStudioContext';
import { useApplicationsAIApply, useApplicationsPageMoves } from './useApplicationsPageMutations';
import {
  useApplicationsKeyboardAndFocus,
  useApplicationsNavSnapshot,
  useApplicationsViewModel,
  useDueFollowUps,
  useLinkedApplicationEffect,
} from './useApplicationsPageNavigation';
import { ApplicationsCommandBar } from './ApplicationsCommandBar';
import { ApplicationsToolbarAndBanners, BoardSkeleton } from './ApplicationsToolbarAndBanners';
import { usePipelineSearch } from './PipelineSearch';
import { ApplicationsContentView } from './ApplicationsContentView';
import { ApplicationsDialogs } from './ApplicationsDialogs';

/** Params that say what is open, not what is listed: changing one keeps the page. */
const KEEPS_PAGE = new Set(['app', 'page', 'followups', 'add']);

/** Pipeline › Applications: the board and dense table of every tracked role. */
export function ApplicationsPage() {
  const { identityEpoch, profile, userId } = useAuth();
  return <ApplicationsPageContent key={`${identityEpoch}:${profile?.id ?? userId ?? 'guest'}`} />;
}

function ApplicationsPageContent() {
  const runtime = useAppRuntime();
  const signedIn = useSignedIn();
  const { loading: authLoading, impersonating } = useAuth();
  const { can } = useEntitlements();
  const canWrite = !impersonating;
  const { push } = useToast();
  const bridge = useCompanionBridge();
  const conflicts = useApplicationConflictPrompt();
  const [linked, setLinked] = useState<Application | null>(null);
  const pipeline = usePipelineApplications(signedIn, conflicts.resolve, linked);
  const tabImport = useTabImportFlow(bridge, signedIn && canWrite, (summary, result) => {
    if (result.savedCount > 0) pipeline.reload();
    push(summary.message, summary.tone);
  });
  const [mailRevision, setMailRevision] = useState(0);
  const { hidden: privateHidden } = useJobsPrivateSurface();
  const followUps = useDueFollowUps(signedIn && !privateHidden);
  const interviewEvents = useTrackerInterviews(signedIn && !privateHidden);
  const loadedAppIds = useMemo(
    () => pipeline.applications.map((row) => row.id),
    [pipeline.applications],
  );
  const applicationMail = useApplicationMail(
    loadedAppIds,
    signedIn && !privateHidden,
    mailRevision,
  );
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [addOpened, setAddOpened] = useState(false);
  const adding = addOpened || searchParams.get('add') === '1';
  const [buildingKit, setBuildingKit] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [velocityOpen, setVelocityOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const followUpsOpen = searchParams.get('followups') === '1';
  const [weeklyReportOpen, setWeeklyReportOpen] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [signal, setSignal] = useState<TrackerSignal | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const filterRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const focusPageRef = useRef(false);
  const loadedOnceRef = useRef(false);
  const removedIdsRef = useRef<Set<string>>(new Set());
  const { prefs, update: updateUiPrefs } = useJobsUiPrefs();
  const { snoozed, snooze, wake, wakeAll } = useApplicationSnooze();

  const rawStageParam = searchParams.get('stage') ?? searchParams.get('status');
  const stageFilter: PipelineStageId | 'all' =
    rawStageParam && PIPELINE_STAGES.some((stage) => stage.id === rawStageParam)
      ? (rawStageParam as PipelineStageId)
      : 'all';

  // Filters live in the URL so a reload or Back from a posting keeps them; the
  // entry's state (a card this page opened) must survive the rewrite.
  const replaceParam = useCallback(
    (name: string, value: string | null) => {
      setSearchParams(
        (previous) => {
          const params = new URLSearchParams(previous);
          if (!KEEPS_PAGE.has(name)) params.delete('page');
          if (name === 'stage') params.delete('status');
          if (value) params.set(name, value);
          else params.delete(name);
          return params;
        },
        { replace: true, state: location.state },
      );
    },
    [setSearchParams, location.state],
  );
  const setStageFilter = useCallback(
    (next: PipelineStageId | 'all') => replaceParam('stage', next === 'all' ? null : next),
    [replaceParam],
  );
  const { search, type, flush, reset } = usePipelineSearch({
    urlQuery: searchParams.get('q') ?? '',
    paged: searchParams.has('page'),
    onWrite: (next) => replaceParam('q', next || null),
  });
  const { query } = search;
  const rawSortParam = searchParams.get('sort');
  const tableSort = useMemo(() => parseTableSort(rawSortParam), [rawSortParam]);
  const setTableSort = useCallback(
    (next: TableSort) => replaceParam('sort', tableSortParam(next)),
    [replaceParam],
  );

  const selectedId = searchParams.get('app');
  useApplicationDetailPreload(selectedId !== null);
  const listed = pipeline.applications.find((row) => row.id === selectedId) ?? null;
  useLinkedApplicationEffect({
    selectedId,
    listed,
    signedIn,
    loading: pipeline.loading,
    removedIdsRef,
    onDropAppParam: () => replaceParam('app', null),
    setLinked,
  });
  const removeSelected = useCallback(
    async (id: string) => {
      removedIdsRef.current.add(id);
      markApplicationDeletedLocally(id, runtime);
      const result = await pipeline.remove(id);
      if (!result.ok) {
        removedIdsRef.current.delete(id);
        forgetApplicationDeletedLocally(id, runtime);
      }
      return result;
    },
    [pipeline, runtime],
  );
  const selected = listed ?? (linked && linked.id === selectedId ? linked : null);

  const view = useApplicationsViewModel({
    pipeline,
    interviewEvents,
    applicationMail,
    snoozed,
    searchParams,
    query,
    stageFilter,
    signal,
    tableSort,
    pipelineView: prefs.pipelineView,
    selectedIds,
  });

  const clearFilters = () => {
    setSignal(null);
    reset('');
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const key of ['q', 'stage', 'page', ...PIPELINE_FILTER_PARAMS]) next.delete(key);
        return next;
      },
      { replace: true, state: location.state },
    );
  };

  const setPage = (page: number) => {
    focusPageRef.current = true;
    replaceParam('page', page === 1 ? null : String(page));
    setSelectedIds(new Set());
  };
  useEffect(() => {
    if (!focusPageRef.current || view.pageRows.length === 0) return;
    focusPageRef.current = false;
    listRef.current?.scrollIntoView?.({ block: 'start' });
    listRef.current
      ?.querySelector<HTMLElement>('[data-application-id]')
      ?.focus({ preventScroll: true });
  }, [view.currentPage, view.pageRows]);

  const toggleSignal = useCallback(
    (next: TrackerSignal) => {
      if (signal === next) {
        setSignal(null);
        return;
      }
      setSignal(next);
      setStageFilter('all');
    },
    [signal, setStageFilter],
  );

  const aiApplyPlan = useAiApplyPlan(can);
  const canAutoApply = signedIn && aiApplyPlan === 'granted';
  const aiApplyLocked = !signedIn || aiApplyPlan === 'locked';
  const { aiOpenRuns, aiApplyingAppId, handleQuickAIApplyClick } = useApplicationsAIApply({
    canAutoApply,
    aiApplyLocked,
    bridge,
  });

  // A card this page opened pushed its own history entry, so closing it steps
  // back off that entry; a card opened from a link replaces the URL instead.
  const openedHere = (location.state as { pipelineCard?: boolean } | null)?.pipelineCard === true;
  const openApplication = useCallback(
    (id: string | null) => {
      if (id === null && openedHere) {
        void navigate(-1);
        return;
      }
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.delete('followups');
          if (id) next.set('app', id);
          else next.delete('app');
          return next;
        },
        id === null ? { replace: true } : { state: { pipelineCard: true } },
      );
    },
    [navigate, openedHere, setSearchParams],
  );

  // The docked detail keeps its form while the list stays in reach.
  const openFromList = (id: string | null) =>
    id === selectedId ? openApplication(id) : leaveUnsaved(() => openApplication(id));

  const { navIds, selectedIndex, stepApplication } = useApplicationsNavSnapshot({
    selectedId,
    ordered: view.ordered,
    applications: pipeline.applications,
    setSearchParams,
    locationState: location.state,
  });

  useApplicationsKeyboardAndFocus({ selectedId, listRef, filterRef });

  const { move, bulkMove, moveToStage, snoozeApplications, snoozeApplication } =
    useApplicationsPageMoves({
      pipeline,
      aiOpenRuns,
      snooze,
      wake,
      setSelectedIds,
      setAnnouncement,
    });

  // Accepting an offer withdraws all other open roles (saved, in_progress, applied, interviewing, offer).
  const openStatuses = new Set(['saved', 'in_progress', 'applied', 'interviewing', 'offer']);
  const otherOpenCount = selected
    ? pipeline.counts
      ? Math.max(
          0,
          (pipeline.counts.saved ?? 0) +
            (pipeline.counts.in_progress ?? 0) +
            (pipeline.counts.applied ?? 0) +
            (pipeline.counts.interviewing ?? 0) +
            (pipeline.counts.offer ?? 0) -
            (openStatuses.has(selected.status) ? 1 : 0),
        )
      : pipeline.applications.filter((a) => a.id !== selected.id && openStatuses.has(a.status))
          .length
    : 0;

  const detailNav =
    selectedIndex >= 0 && navIds.length > 1
      ? { index: selectedIndex, total: navIds.length, onStep: stepApplication }
      : undefined;

  const studio = useJobsStudioOptional();
  const roomy = useStudioDockInline();
  const dockInStudio = Boolean(studio && roomy && studio.prefs.rightOpen);
  useRegisterStudioInspector(
    dockInStudio && selected
      ? {
          id: `app:${selected.id}`,
          title: applicationTitle(selected),
          subtitle: applicationCompany(selected) || undefined,
          badge: statusLabel(selected.status),
          revision: `${selected.id}:${selected.status}:${selected.updatedAt}:${selected.notes}:${selectedIndex}`,
          onClear: () => leaveUnsaved(() => openApplication(null)),
          render: () => (
            <ApplicationDetailPanel
              embedded
              app={selected}
              interview={view.nextInterviews.get(selected.id)}
              otherOpenCount={otherOpenCount}
              nav={detailNav}
              signedIn={signedIn}
              canWrite={canWrite}
              onClose={() => openApplication(null)}
              onMove={(status) => void move(selected, status)}
              onReviewed={pipeline.reload}
              onOfferAccepted={pipeline.reload}
              onSaveNotes={(notes, base) => pipeline.patch(selected.id, { notes }, base)}
              onPatch={(patch, base) => pipeline.patch(selected.id, patch, base)}
              onRemove={() => removeSelected(selected.id)}
            />
          ),
        }
      : null,
  );

  // Only the first load blanks the page: a refresh (the button, a reviewed
  // tentative entry, a new kit) keeps the board and an open detail on screen.
  if (!pipeline.loading) loadedOnceRef.current = true;
  if (authLoading || (pipeline.loading && !loadedOnceRef.current)) return <BoardSkeleton />;

  const empty = pipeline.applications.length === 0;
  const toggleHistory = () => {
    setSelectedIds(new Set());
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete('page');
        if (view.showHistory) {
          next.delete('history');
          if (view.activeStage === 'closed') {
            next.delete('stage');
            next.delete('status');
          }
          if (['rejected', 'withdrawn', 'no_response'].includes(next.get('outcome') ?? ''))
            next.delete('outcome');
        } else {
          next.set('history', '1');
        }
        return next;
      },
      { replace: true, state: location.state },
    );
  };
  const setArchived = async (app: Application, archived: boolean) => {
    const result = await pipeline.patch(app.id, { archived }, app);
    if (!result.ok) {
      push(result.error, 'bad');
      return;
    }
    if (result.resolution === 'theirs') return;
    const message = archived
      ? `Archived ${applicationTitle(app)}. Find it in history.`
      : `Restored ${applicationTitle(app)}.`;
    setAnnouncement(message);
    push(message, 'info');
  };
  const openAdd = () => setAddOpened(true);
  const filtering =
    Boolean(query) || view.activeStage !== 'all' || signal !== null || view.extraFiltering;

  return (
    <div className="grid gap-3">
      <p className="sr-only" role="status" aria-label="Pipeline action" aria-live="polite">
        {announcement}
      </p>

      <ApplicationsCommandBar
        empty={empty}
        filtering={filtering}
        signedIn={signedIn}
        canWrite={canWrite}
        canAutoApply={!aiApplyLocked}
        privateHidden={privateHidden}
        pipelineView={prefs.pipelineView}
        applications={pipeline.applications}
        counts={pipeline.counts}
        hasMore={pipeline.hasMore}
        snoozedCount={snoozed.size}
        visibleCount={view.visible.length}
        ordered={view.ordered}
        pageRows={view.pageRows}
        pageCount={view.pageCount}
        activeStage={view.activeStage}
        renderTabImportMenuItem={tabImport.menuItem}
        onViewChange={(pipelineView) => updateUiPrefs({ pipelineView })}
        onOpenAdd={openAdd}
        onOpenImport={() => setImporting(true)}
        onOpenNewKit={() => setBuildingKit(true)}
        onOpenFollowUps={() => replaceParam('followups', '1')}
        onOpenVelocity={() => setVelocityOpen(true)}
        onOpenRules={() => setRulesOpen(true)}
        onRefresh={() => {
          pipeline.reload();
          setMailRevision((value) => value + 1);
        }}
        onOpenWeeklyReport={() => setWeeklyReportOpen(true)}
        onOpenWorkSearchExport={() => setExporting(true)}
      />

      <ApplicationsToolbarAndBanners
        showHistory={view.showHistory}
        historyCount={view.historyCount}
        onToggleHistory={toggleHistory}
        empty={empty}
        filtering={filtering}
        signedIn={signedIn}
        canWrite={canWrite}
        privateHidden={privateHidden}
        activeStage={view.activeStage}
        stageTotals={view.stageTotals}
        search={search}
        searchParams={searchParams}
        filterRef={filterRef}
        applications={pipeline.applications}
        counts={pipeline.counts}
        total={pipeline.total}
        hasMore={pipeline.hasMore}
        loadingMore={pipeline.loadingMore}
        error={pipeline.error}
        needsRefresh={pipeline.needsRefresh}
        followUps={followUps}
        interviewEvents={interviewEvents}
        loadedIds={view.loadedIds}
        signal={signal}
        followUpCount={view.followUpCount}
        staleCount={view.staleCount}
        snoozedEntries={view.snoozedEntries}
        visible={view.visible}
        selectedVisible={view.selectedVisible}
        onTypeSearch={type}
        onLeaveSearch={flush}
        onSelectStage={(next) => {
          setSignal(null);
          setStageFilter(next);
        }}
        onReplaceParam={replaceParam}
        onClearFilters={clearFilters}
        onToggleSignal={toggleSignal}
        onOpenApplication={openFromList}
        onWake={wake}
        onWakeAll={wakeAll}
        onLoadMore={pipeline.loadMore}
        onReload={pipeline.reload}
        onBulkMove={(apps, status) => void bulkMove(apps, status)}
        onSnoozeApplications={snoozeApplications}
        onClearSelection={() => setSelectedIds(new Set())}
      />

      <ApplicationsContentView
        empty={empty}
        pipelineError={pipeline.error}
        filtering={filtering}
        canWrite={canWrite}
        signedIn={signedIn}
        canAutoApply={!aiApplyLocked}
        pipelineView={prefs.pipelineView}
        query={query}
        signal={signal}
        activeStage={view.activeStage}
        showHistory={view.showHistory}
        historyCount={view.historyCount}
        onToggleHistory={toggleHistory}
        onArchive={setArchived}
        awakeCount={view.awake.length}
        visible={view.visible}
        pageRows={view.pageRows}
        awakeCounts={view.awakeCounts}
        snoozedEntries={view.snoozedEntries}
        nextInterviews={view.nextInterviews}
        applicationMail={applicationMail}
        tableSort={tableSort}
        selectedId={selectedId}
        selectedIds={selectedIds}
        aiOpenRuns={aiOpenRuns}
        aiApplyingAppId={aiApplyingAppId}
        listRef={listRef}
        currentPage={view.currentPage}
        pageSize={view.pageSize}
        pageTotal={view.pageTotal}
        loadingMore={pipeline.loadingMore}
        onOpenAdd={openAdd}
        onWakeAll={wakeAll}
        onClearFilters={clearFilters}
        onSortChange={setTableSort}
        onToggleSelect={(id) =>
          setSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
          })
        }
        onToggleAll={(checked) =>
          setSelectedIds(checked ? new Set(view.pageRows.map((app) => app.id)) : new Set())
        }
        onOpenApplication={openFromList}
        onMoveToStage={moveToStage}
        onMoveStatus={(app, status) => void move(app, status)}
        onAIApply={handleQuickAIApplyClick}
        onSnooze={snoozeApplication}
        onPage={setPage}
        onPageSize={(size) => {
          replaceParam('size', String(size));
          setSelectedIds(new Set());
        }}
      />

      <ApplicationsDialogs
        signedIn={signedIn}
        canWrite={canWrite}
        canAutoApply={canAutoApply}
        privateHidden={privateHidden}
        pipeline={pipeline}
        adding={adding}
        buildingKit={buildingKit}
        importing={importing}
        exporting={exporting}
        velocityOpen={velocityOpen}
        rulesOpen={rulesOpen}
        followUpsOpen={followUpsOpen}
        weeklyReportOpen={weeklyReportOpen}
        tabImportDialog={tabImport.dialog}
        conflictsDialog={conflicts.dialog}
        selected={selected}
        dockInStudio={dockInStudio}
        selectedInterview={selected ? view.nextInterviews.get(selected.id) : undefined}
        detailNav={detailNav}
        otherOpenCount={otherOpenCount}
        onCloseAdding={() => {
          setAddOpened(false);
          if (searchParams.has('add')) replaceParam('add', null);
        }}
        onCloseBuildingKit={() => setBuildingKit(false)}
        onCloseImporting={() => setImporting(false)}
        onCloseExporting={() => setExporting(false)}
        onCloseVelocity={() => setVelocityOpen(false)}
        onCloseRules={() => setRulesOpen(false)}
        onCloseFollowUps={() => replaceParam('followups', null)}
        onCloseWeeklyReport={() => setWeeklyReportOpen(false)}
        onOpenApplication={openFromList}
        onCloseDetail={() => openApplication(null)}
        onMoveSelected={(app, status) => void move(app, status)}
        onRemoveSelected={removeSelected}
      />
    </div>
  );
}
