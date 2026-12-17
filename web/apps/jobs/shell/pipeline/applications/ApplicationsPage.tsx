import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  BellRing,
  Bot,
  Braces,
  Download,
  FileDown,
  FileUp,
  Kanban,
  Link2,
  PackagePlus,
  Plus,
  RefreshCw,
  Search,
  Sheet,
  Table2,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { Notice, Skeleton } from '@linearbits/design/components';
import { useAuth } from '@/platform/session/authContext';
import { AuthButton } from '@/shell/auth/AuthButton';
import { useEntitlements } from '@/hooks/useEntitlements';
import { useToast } from '@linearbits/shared/ui/toast';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { useUpgradeCheckout } from '@jobs/hooks/useUpgradeCheckout';
import {
  AI_APPLY_CHANGED_EVENT,
  dispatchAIApply,
  formatDispatchToast,
  isAIApplyUpgradeError,
} from '@jobs/shell/apply/ai-apply/aiApplyActions';
import { getAIApplyOpenApplications } from '@jobs/shell/apply/ai-apply/aiApplyApi';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import { useTabImportFlow } from '@jobs/shell/hub/shared/TabImportDialog';
import {
  JobsCommandRow,
  JobsSegmented,
  type JobsSegment,
  type JobsStat,
} from '@jobs/design/components/JobsCommandRow';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { useJobsPrivateSurface } from '@jobs/hooks/useJobsPrivateSurface';
import { applicationsExportPath } from '@jobs/shell/jobs/data/featuresApi';
import { anyJobsPopoverOpen } from '@jobs/shell/hub/job-search/FilterDropdown';
import {
  getApplication,
  listFollowUps,
  type Application,
  type ApplicationCounts,
  type ApplicationStatus,
  type FollowUp,
} from '@jobs/shell/jobs/data/jobsApi';
import {
  isActiveStatus,
  PIPELINE_STAGES,
  stageOf,
  statusLabel,
  type PipelineStage,
  type PipelineStageId,
} from '@jobs/shell/hub/applications/pipelineMeta';
import {
  FoldedStatPills,
  MenuItem,
  MenuLabel,
  MoreMenu,
} from '@jobs/shell/hub/shared/JobsCondense';
import {
  filterPipelineRows,
  pipelinePage,
  pipelinePageSize,
  PIPELINE_FILTER_PARAMS,
} from './pipelineView';
import { PipelineFilters, PipelineFilterSummary, PipelinePagination } from './PipelineViewControls';
import { PipelineLifecycleSettings } from './PipelineLifecycleSettings';
import { ApplicationDetail } from './ApplicationDetail';
import { CsvImportDialog } from './CsvImportDialog';
import { FirstRunPanel } from './FirstRunPanel';
import { PipelineBoard, stageCounts } from './PipelineBoard';
import {
  parseTableSort,
  PipelineTable,
  sortApplications,
  tableSortParam,
  type TableSort,
} from './PipelineTable';
import { QuickAddDialog } from './QuickAddForm';
import { NewKitDialog } from '@jobs/shell/apply/kits/NewKitDialog';
import { TrackerInsights } from './TrackerStatsStrip';
import { applicationCompany, applicationTitle, matchesApplication } from './applicationText';
import { downloadTrackerCsv } from './trackerCsv';
import { isPlainKey, openModalCount } from './trackerKeys';
import { isTypingTarget } from '@jobs/lib/dom/typingTarget';
import { isStaleApplication, needsFollowUp, nextInterviewByApplication } from './trackerSignals';
import { formatWake, SNOOZE_OPTIONS, useApplicationSnooze } from './trackerSnooze';
import { TrackerSignalsMenu, type SnoozedEntry, type TrackerSignal } from './TrackerSignalsMenu';
import { usePipelineApplications } from './usePipelineApplications';
import { useApplicationConflictPrompt } from './ApplicationConflictDialog';
import { useTrackerInterviews } from './useTrackerInterviews';
import { useApplicationMail } from './useApplicationMail';
import {
  useJobsStudioOptional,
  useRegisterStudioInspector,
  useStudioDockInline,
} from '@jobs/shell/studio/JobsStudioContext';

/** Stage pills shown in the command row; the rest fold into a "+N" popover. */
const STAGE_PILLS_SHOWN = 3;

const VIEW_OPTIONS: readonly JobsSegment<'table' | 'board'>[] = [
  { id: 'table', label: 'Table', icon: Table2 },
  { id: 'board', label: 'Board', icon: Kanban },
];

const WorkSearchExportDialog = lazy(() =>
  import('@jobs/shell/hub/workSearch/WorkSearchExportDialog').then((m) => ({
    default: m.WorkSearchExportDialog,
  })),
);
const PipelineVelocityDialog = lazy(() =>
  import('./PipelineVelocityDialog').then((m) => ({ default: m.PipelineVelocityDialog })),
);
const FollowUpQueueDialog = lazy(() =>
  import('./FollowUpQueueDialog').then((m) => ({ default: m.FollowUpQueueDialog })),
);
const WeeklyCareerReportDialog = lazy(() =>
  import('@jobs/shell/dashboard/WeeklyCareerReportDialog').then((m) => ({
    default: m.WeeklyCareerReportDialog,
  })),
);

/** "9 active · 2 sent this week": the board's headline in one line (Closed has its own pill). */
function pipelineSummary(
  rows: readonly Application[],
  counts: ApplicationCounts | undefined,
  snoozed: number,
): string {
  const active = counts
    ? (counts.tentative ?? 0) +
      (counts.saved ?? 0) +
      (counts.applied ?? 0) +
      (counts.interviewing ?? 0) +
      (counts.offer ?? 0)
    : rows.filter((row) => isActiveStatus(row.status)).length;
  const parts = [`${active} active`];
  if (counts && (counts.appliedLast7 ?? 0) > 0) parts.push(`${counts.appliedLast7} sent this week`);
  if (snoozed > 0) parts.push(`${snoozed} snoozed`);
  return parts.join(' · ');
}

/** The server aggregate less the loaded rows that are snoozed, so stage totals match the board. */
function countsWithout(
  counts: ApplicationCounts | undefined,
  hidden: readonly Application[],
): ApplicationCounts | undefined {
  if (!counts || hidden.length === 0) return counts;
  const next = { ...counts };
  for (const app of hidden) {
    next[app.status] = Math.max(0, (next[app.status] ?? 0) - 1);
    next.total = Math.max(0, next.total - 1);
  }
  return next;
}

/** Contact follow-ups that are due now (signed in, not while impersonating). */
function useDueFollowUps(enabled: boolean): FollowUp[] {
  const [rows, setRows] = useState<FollowUp[]>([]);
  useEffect(() => {
    if (!enabled) {
      setRows([]);
      return;
    }
    let alive = true;
    void listFollowUps()
      .then((list) => {
        if (alive) setRows([...list].sort((a, b) => a.followUpAt.localeCompare(b.followUpAt)));
      })
      .catch(() => {
        if (alive) setRows([]);
      });
    return () => {
      alive = false;
    };
  }, [enabled]);
  return rows;
}

function BoardSkeleton() {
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

/** Pipeline › Applications: the board and dense table of every tracked role. */
export function ApplicationsPage() {
  const { identityEpoch, profile, userId } = useAuth();
  return <ApplicationsPageContent key={`${identityEpoch}:${profile?.id ?? userId ?? 'guest'}`} />;
}

function ApplicationsPageContent() {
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
  const query = searchParams.get('q') ?? '';
  const [showPeripheral, setShowPeripheral] = useState(false);
  const [adding, setAdding] = useState(() => searchParams.get('add') === '1');
  const [buildingKit, setBuildingKit] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [velocityOpen, setVelocityOpen] = useState(false);
  const followUpsOpen = searchParams.get('followups') === '1';
  const [weeklyReportOpen, setWeeklyReportOpen] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [signal, setSignal] = useState<TrackerSignal | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [aiQueuedAppIds, setAiQueuedAppIds] = useState<Set<string>>(() => new Set());
  const [aiApplyingAppId, setAiApplyingAppId] = useState<string | null>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const focusPageRef = useRef(false);
  const loadedOnceRef = useRef(false);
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
          if (name !== 'app' && name !== 'page' && name !== 'followups') params.delete('page');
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
  const setQuery = useCallback(
    (next: string) => {
      replaceParam('q', next.trim() ? next : null);
    },
    [replaceParam],
  );
  const rawSortParam = searchParams.get('sort');
  const tableSort = useMemo(() => parseTableSort(rawSortParam), [rawSortParam]);
  const setTableSort = useCallback(
    (next: TableSort) => replaceParam('sort', tableSortParam(next)),
    [replaceParam],
  );

  const selectedId = searchParams.get('app');
  const listed = pipeline.applications.find((row) => row.id === selectedId) ?? null;
  // A link can name an application past the page the board loaded; fetch it.
  const dropAppParam = useRef(() => replaceParam('app', null));
  dropAppParam.current = () => replaceParam('app', null);
  useEffect(() => {
    if (!selectedId || listed || !signedIn) {
      setLinked(null);
      return;
    }
    if (pipeline.loading) return;
    let cancelled = false;
    void getApplication(selectedId).then(
      (app) => {
        if (cancelled) return;
        if (app) {
          setLinked(app);
          return;
        }
        push('That application is no longer on your tracker.', 'info');
        dropAppParam.current();
      },
      () => {
        if (!cancelled) push('That application could not be opened. Try again.', 'bad');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [selectedId, listed, signedIn, pipeline.loading, push]);
  const selected = listed ?? (linked && linked.id === selectedId ? linked : null);
  const nextInterviews = useMemo(
    () => nextInterviewByApplication(interviewEvents),
    [interviewEvents],
  );
  // Snoozed roles sit out of the board, its counts and its signals until they wake.
  const { awake, asleep } = useMemo(() => {
    const awakeRows: Application[] = [];
    const asleepRows: Application[] = [];
    for (const row of pipeline.applications) {
      (snoozed.has(row.id) ? asleepRows : awakeRows).push(row);
    }
    return { awake: awakeRows, asleep: asleepRows };
  }, [pipeline.applications, snoozed]);
  const loadedIds = useMemo(
    () => new Set(pipeline.applications.map((row) => row.id)),
    [pipeline.applications],
  );
  const awakeCounts = useMemo(
    () => countsWithout(pipeline.counts, asleep),
    [pipeline.counts, asleep],
  );
  const snoozedEntries = useMemo<SnoozedEntry[]>(
    () =>
      [...snoozed]
        .map(([id, until]) => ({
          id,
          until,
          app: pipeline.applications.find((row) => row.id === id) ?? null,
        }))
        .sort((a, b) => a.until.localeCompare(b.until)),
    [snoozed, pipeline.applications],
  );
  // A role with an interview booked has had its reply; it is neither stale nor owed a nudge.
  const signalIds = useMemo(() => {
    const quiet = awake.filter((row) => !nextInterviews.has(row.id));
    return {
      'follow-up': new Set(quiet.filter((row) => needsFollowUp(row)).map((row) => row.id)),
      stale: new Set(quiet.filter((row) => isStaleApplication(row)).map((row) => row.id)),
    } satisfies Record<TrackerSignal, Set<string>>;
  }, [awake, nextInterviews]);
  // A signal pill counts the whole tracker, so it replaces the stage filter
  // rather than narrowing it (a Saved filter plus "Needs follow-up" was empty) —
  // also when Back restores a `?stage=` while a signal is on.
  const activeStage: PipelineStageId | 'all' = signal ? 'all' : stageFilter;
  const baseVisible = useMemo(
    () =>
      awake.filter((row) => {
        if (query && !matchesApplication(row, query)) return false;
        if (activeStage !== 'all' && stageOf(row.status).id !== activeStage) return false;
        if (signal && !signalIds[signal].has(row.id)) return false;
        return true;
      }),
    [awake, query, activeStage, signal, signalIds],
  );
  const visible = useMemo(
    () => filterPipelineRows(baseVisible, searchParams, applicationMail),
    [baseVisible, searchParams, applicationMail],
  );
  const extraFiltering = PIPELINE_FILTER_PARAMS.some((key) => searchParams.has(key));
  const pageSize = pipelinePageSize(searchParams.get('size'));
  const requestedPage = pipelinePage(searchParams.get('page'));
  const needsFullList =
    Boolean(query) ||
    activeStage !== 'all' ||
    signal !== null ||
    extraFiltering ||
    tableSort.key !== 'updated' ||
    tableSort.dir !== 'desc' ||
    prefs.pipelineView === 'board';
  const pageTotal = needsFullList
    ? visible.length
    : Math.max(visible.length, pipeline.total - asleep.length);
  const pageCount = Math.max(1, Math.ceil(pageTotal / pageSize));
  const currentPage = pipeline.hasMore ? requestedPage : Math.min(requestedPage, pageCount);
  const loadMoreApps = pipeline.loadMore;
  const shouldLoadMore =
    pipeline.hasMore &&
    !pipeline.loading &&
    !pipeline.loadingMore &&
    !pipeline.error &&
    (needsFullList || requestedPage * pageSize > visible.length);
  useEffect(() => {
    if (shouldLoadMore) loadMoreApps();
  }, [shouldLoadMore, loadMoreApps]);
  const clearFilters = () => {
    setSignal(null);
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const key of ['q', 'stage', 'page', ...PIPELINE_FILTER_PARAMS]) next.delete(key);
        return next;
      },
      { replace: true, state: location.state },
    );
  };
  const expandedBoard = showPeripheral || activeStage === 'saved' || activeStage === 'closed';
  const ordered = useMemo(
    () =>
      prefs.pipelineView === 'table'
        ? sortApplications(visible, tableSort)
        : PIPELINE_STAGES.filter(
            (stage) => expandedBoard || (stage.id !== 'saved' && stage.id !== 'closed'),
          ).flatMap((stage) => visible.filter((row) => stageOf(row.status).id === stage.id)),
    [visible, tableSort, prefs.pipelineView, expandedBoard],
  );
  const pageRows = useMemo(
    () => ordered.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [ordered, currentPage, pageSize],
  );
  const setPage = (page: number) => {
    focusPageRef.current = true;
    replaceParam('page', page === 1 ? null : String(page));
    setSelectedIds(new Set());
  };
  useEffect(() => {
    if (!focusPageRef.current || pageRows.length === 0) return;
    focusPageRef.current = false;
    listRef.current?.scrollIntoView?.({ block: 'start' });
    listRef.current
      ?.querySelector<HTMLElement>('[data-application-id]')
      ?.focus({ preventScroll: true });
  }, [currentPage, pageRows]);
  const stageTotals = useMemo(() => stageCounts(awake, awakeCounts), [awake, awakeCounts]);
  const staleCount = signalIds.stale.size;
  const followUpCount = signalIds['follow-up'].size;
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
  const selectedVisible = useMemo(
    () =>
      (prefs.pipelineView === 'table' ? pageRows : visible).filter((app) =>
        selectedIds.has(app.id),
      ),
    [visible, pageRows, prefs.pipelineView, selectedIds],
  );

  const canAutoApply = signedIn && can('auto_apply');
  const { startUpgrade: startAIApplyUpgrade, available: aiApplyUpgradeAvailable } =
    useUpgradeCheckout('auto_apply', 'applications-tracker');

  useEffect(() => {
    if (!canAutoApply) {
      setAiQueuedAppIds(new Set());
      return;
    }
    let cancelled = false;
    const refresh = () => {
      void getAIApplyOpenApplications()
        .then((rows) => {
          if (cancelled) return;
          setAiQueuedAppIds(new Set(rows.map((r) => r.applicationId)));
        })
        .catch(() => {});
    };
    refresh();
    window.addEventListener(AI_APPLY_CHANGED_EVENT, refresh);
    return () => {
      cancelled = true;
      window.removeEventListener(AI_APPLY_CHANGED_EVENT, refresh);
    };
  }, [canAutoApply]);

  const handleQuickAIApply = useCallback(
    async (app: Application) => {
      if (!canAutoApply) {
        if (aiApplyUpgradeAvailable) startAIApplyUpgrade();
        else push('AI Apply is a Pro feature. Upgrade to Pro to automate applications.', 'info');
        return;
      }
      setAiApplyingAppId(app.id);
      try {
        const result = await dispatchAIApply({
          applicationIds: [app.id],
          autoEnableIfPaused: true,
          bridge,
        });
        if (result.queued.some((run) => run.applicationId === app.id)) {
          setAiQueuedAppIds((prev) => new Set(prev).add(app.id));
        }
        const toast = formatDispatchToast(result);
        push(toast.text, toast.tone);
      } catch (err) {
        if (isAIApplyUpgradeError(err) && aiApplyUpgradeAvailable) {
          startAIApplyUpgrade();
        } else {
          push('Could not queue AI Apply.', 'bad');
        }
      } finally {
        setAiApplyingAppId((prev) => (prev === app.id ? null : prev));
      }
    },
    [aiApplyUpgradeAvailable, bridge, canAutoApply, push, startAIApplyUpgrade],
  );
  const handleQuickAIApplyClick = useCallback(
    (app: Application) => {
      void handleQuickAIApply(app);
    },
    [handleQuickAIApply],
  );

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

  // Prev/next walks the order the list had when the detail opened: editing the
  // open card bumps its updatedAt (re-sorting it) or can drop it from a filter.
  const [navSnapshot, setNavSnapshot] = useState<{ anchor: string; ids: string[] } | null>(null);
  if (!selectedId) {
    if (navSnapshot) setNavSnapshot(null);
  } else if (
    !navSnapshot ||
    (navSnapshot.ids.length === 0 && ordered.length > 0) ||
    (navSnapshot.anchor !== selectedId && !navSnapshot.ids.includes(selectedId))
  ) {
    setNavSnapshot({ anchor: selectedId, ids: ordered.map((row) => row.id) });
  }
  const navIds = useMemo(() => {
    if (!navSnapshot) return [];
    const present = new Set(pipeline.applications.map((row) => row.id));
    return navSnapshot.ids.filter((id) => present.has(id));
  }, [navSnapshot, pipeline.applications]);
  // Stepping between cards replaces the entry, so closing still steps back once.
  const selectedIndex = selectedId ? navIds.indexOf(selectedId) : -1;
  const stepApplication = useCallback(
    (direction: -1 | 1) => {
      const target = navIds[selectedIndex + direction];
      if (selectedIndex < 0 || !target) return;
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.set('app', target);
          return next;
        },
        { replace: true, state: location.state },
      );
    },
    [navIds, selectedIndex, setSearchParams, location.state],
  );

  // Closing the detail puts focus back on its card or row: a stage move or a
  // j/k step remounted or swapped the element the sheet would have restored.
  const lastOpenId = useRef(selectedId);
  useEffect(() => {
    const closed = lastOpenId.current;
    lastOpenId.current = selectedId;
    if (!closed || selectedId) return;
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      !active.hasAttribute('data-application-id')
    ) {
      return;
    }
    listRef.current
      ?.querySelector<HTMLElement>(`[data-application-id="${CSS.escape(closed)}"]`)
      ?.focus();
  }, [selectedId]);

  // "/" focuses the filter; j and k walk the cards or rows in the order shown.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isPlainKey(event) || isTypingTarget(event.target) || openModalCount() > 0) return;
      // An open pill popover (More, Insights, Follow-ups) keeps its keys.
      if (anyJobsPopoverOpen()) return;
      if (event.key === '/') {
        if (!filterRef.current) return;
        event.preventDefault();
        filterRef.current.focus();
        return;
      }
      if (event.key !== 'j' && event.key !== 'k') return;
      const items = Array.from(
        listRef.current?.querySelectorAll<HTMLElement>('[data-application-id]') ?? [],
      );
      if (items.length === 0) return;
      event.preventDefault();
      const current = items.findIndex((item) => item === document.activeElement);
      const next =
        current < 0
          ? 0
          : Math.min(items.length - 1, Math.max(0, current + (event.key === 'j' ? 1 : -1)));
      items[next]?.focus();
      items[next]?.scrollIntoView?.({ block: 'nearest' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Undo reads the rows and AI Apply queue as they are when it is clicked, not when the move ran.
  const rowsRef = useRef(pipeline.applications);
  rowsRef.current = pipeline.applications;
  const aiQueuedRef = useRef(aiQueuedAppIds);
  aiQueuedRef.current = aiQueuedAppIds;
  /**
   * Whether a stage move can be put back by a plain move. Not when the server
   * did more than change the stage: the first move to Applied stamps the
   * applied date, and leaving Saved cancels any queued AI Apply run; moving
   * back would undo neither.
   */
  const undoBlocker = useCallback(
    (app: Application, status: ApplicationStatus): 'dated' | 'ai' | 'saved' | null => {
      if (status === 'applied' && !app.appliedAt) return 'dated';
      if (status !== 'saved' && aiQueuedRef.current.has(app.id)) return 'ai';
      if (app.status === 'saved') return 'saved';
      return null;
    },
    [],
  );
  const moveRef = useRef<
    (app: Application, status: ApplicationStatus, options?: { undo?: boolean }) => Promise<boolean>
  >(async () => false);
  const move = useCallback(
    async (app: Application, status: ApplicationStatus, { undo = true } = {}): Promise<boolean> => {
      if (app.status === status) return false;
      if (app.status === 'tentative') {
        push('Open this tentative entry and review its details before moving it.', 'info');
        return false;
      }
      const blocker = undoBlocker(app, status);
      const result = await pipeline.move(app.id, status);
      const name = applicationTitle(app);
      if (!result.ok) {
        push(result.error, 'bad');
        setAnnouncement(`Could not move ${name}.`);
        return false;
      }
      if (result.resolution === 'theirs') {
        const kept = `Kept the stage ${name} was given elsewhere.`;
        push(kept, 'info');
        setAnnouncement(kept);
        return false;
      }
      if (stageOf(status).id === 'saved' || stageOf(status).id === 'closed')
        setShowPeripheral(true);
      setAnnouncement(`Moved ${name} to ${statusLabel(status)}.`);
      if (!undo) return true;
      if (status === 'rejected') {
        push(`Moved ${name} to Closed as rejected.`, 'info', {
          label: 'Mark withdrawn',
          onClick: () => {
            // Like Undo: only a role still where this move put it is changed.
            const current = rowsRef.current.find((row) => row.id === app.id);
            if (!current || current.status !== status) {
              push(`${name} has moved since, so it was not marked withdrawn.`, 'info');
              return;
            }
            void moveRef.current(current, 'withdrawn', { undo: false });
          },
        });
        return true;
      }
      if (blocker) {
        // No Undo: say what the move did that a move back would not reverse.
        push(
          blocker === 'dated'
            ? `Moved ${name} to Applied and dated it today.`
            : blocker === 'ai'
              ? `Moved ${name} to ${statusLabel(status)}. Its queued AI Apply run was canceled.`
              : `Moved ${name} to ${statusLabel(status)}.`,
          'info',
        );
        return true;
      }
      // A drag or a stage pick lands on the server at once; the toast puts it back.
      const previous = app.status;
      push(`Moved ${name} to ${statusLabel(status)}.`, 'info', {
        label: 'Undo',
        onClick: () => {
          const current = rowsRef.current.find((row) => row.id === app.id);
          if (!current || current.status !== status) {
            push(`${name} has moved since, so there is nothing to undo.`, 'info');
            return;
          }
          void moveRef.current(current, previous, { undo: false }).then((ok) => {
            if (ok) setAnnouncement(`Moved ${name} back to ${statusLabel(previous)}.`);
          });
        },
      });
      return true;
    },
    [pipeline, push, undoBlocker],
  );
  moveRef.current = move;

  const bulkMove = useCallback(
    async (apps: readonly Application[], status: ApplicationStatus) => {
      const targets = apps.filter((app) => app.status !== status && app.status !== 'tentative');
      if (apps.some((app) => app.status === 'tentative'))
        push('Tentative entries were skipped. Open each one to review it first.', 'info');
      if (targets.length === 0) return;
      const label = statusLabel(status);
      const roles = (n: number) => `${n} ${n === 1 ? 'role' : 'roles'}`;
      if (
        (status === 'rejected' || status === 'withdrawn' || status === 'no_response') &&
        targets.length > 1 &&
        !(await requestConfirm({
          title: `Move ${roles(targets.length)} to ${label}?`,
          body: `Move ${roles(targets.length)} to ${label}? They leave your active pipeline.`,
          confirmLabel: `Move to ${label}`,
        }))
      ) {
        return;
      }
      setSelectedIds(new Set());
      const undoable = targets.every((app) => undoBlocker(app, status) === null);
      const results = await Promise.all(targets.map((app) => pipeline.move(app.id, status)));
      const failed = results.filter((result) => !result.ok).length;
      const movedApps = targets.filter((_, index) => {
        const result = results[index];
        return result?.ok && result.resolution !== 'theirs';
      });
      const moved = movedApps.length;
      const kept = targets.length - failed - moved;
      const message = [
        moved > 0 ? `Moved ${roles(moved)} to ${label}.` : '',
        kept > 0 ? `${roles(kept)} kept the stage set elsewhere.` : '',
        failed === 0
          ? ''
          : moved === 0 && kept === 0
            ? `Could not move ${roles(failed)}. Try again.`
            : `${roles(failed)} could not be moved.`,
      ]
        .filter(Boolean)
        .join(' ');
      setAnnouncement(message);
      // Each role goes back to the stage it came from, and only if it is still where this put it.
      const undo =
        moved > 0 && undoable
          ? {
              label: 'Undo',
              onClick: () => {
                const still = movedApps.filter(
                  (app) => rowsRef.current.find((row) => row.id === app.id)?.status === status,
                );
                const skipped = movedApps.length - still.length;
                void Promise.all(still.map((app) => pipeline.move(app.id, app.status))).then(
                  (undone) => {
                    const back = undone.filter((result) => result.ok).length;
                    const missed = still.length - back;
                    const parts = [`Moved ${roles(back)} back.`];
                    if (skipped) parts.push(`${roles(skipped)} had moved since.`);
                    if (missed) parts.push(`${roles(missed)} could not be moved.`);
                    const text = parts.join(' ');
                    setAnnouncement(text);
                    if (skipped || missed) push(text, missed ? 'bad' : 'info');
                  },
                );
              },
            }
          : undefined;
      push(message, failed > 0 ? 'bad' : 'good', undo);
    },
    [pipeline, push, undoBlocker],
  );

  const moveToStage = useCallback(
    (app: Application, stage: PipelineStage) => void move(app, stage.target),
    [move],
  );

  // A snooze lives on this device only: the application keeps its stage on the server.
  const snoozeApplications = useCallback(
    (apps: readonly Application[], days: number) => {
      if (apps.length === 0) return;
      let until = '';
      for (const app of apps) until = snooze(app.id, days);
      setSelectedIds((prev) => {
        if (!apps.some((app) => prev.has(app.id))) return prev;
        const next = new Set(prev);
        for (const app of apps) next.delete(app.id);
        return next;
      });
      const name = apps.length === 1 ? `“${applicationTitle(apps[0]!)}”` : `${apps.length} roles`;
      const message = `Snoozed ${name} until ${formatWake(until)}.`;
      setAnnouncement(message);
      push(message, 'info', {
        label: 'Undo',
        onClick: () => {
          for (const app of apps) wake(app.id);
        },
      });
    },
    [push, snooze, wake],
  );
  const snoozeApplication = useCallback(
    (app: Application, days: number) => snoozeApplications([app], days),
    [snoozeApplications],
  );

  // Accepting an offer can withdraw the other open roles; both detail surfaces offer it.
  const otherOpenCount = selected
    ? pipeline.applications.filter(
        (a) =>
          a.id !== selected.id &&
          (a.status === 'saved' || a.status === 'applied' || a.status === 'interviewing'),
      ).length
    : 0;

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
          onClear: () => openApplication(null),
          render: () => (
            <ApplicationDetail
              embedded
              app={selected}
              interview={nextInterviews.get(selected.id)}
              otherOpenCount={otherOpenCount}
              nav={
                selectedIndex >= 0 && navIds.length > 1
                  ? { index: selectedIndex, total: navIds.length, onStep: stepApplication }
                  : undefined
              }
              signedIn={signedIn}
              canWrite={canWrite}
              onClose={() => openApplication(null)}
              onMove={(status) => void move(selected, status)}
              onReviewed={pipeline.reload}
              onOfferAccepted={pipeline.reload}
              onSaveNotes={(notes, base) => pipeline.patch(selected.id, { notes }, base)}
              onPatch={(patch, base) => pipeline.patch(selected.id, patch, base)}
              onRemove={() => pipeline.remove(selected.id)}
            />
          ),
        }
      : null,
  );

  // Only the first load blanks the page: a refresh (the button, a reviewed
  // tentative entry, a new kit) keeps the board and an open detail on screen.
  if (!pipeline.loading) loadedOnceRef.current = true;
  if (authLoading || (pipeline.loading && !loadedOnceRef.current)) return <BoardSkeleton />;
  const refreshing = pipeline.loading;

  const empty = pipeline.applications.length === 0;
  const openAdd = () => setAdding(true);
  const filtering = Boolean(query) || activeStage !== 'all' || signal !== null || extraFiltering;
  const stageItems: JobsStat[] = PIPELINE_STAGES.map((stage) => ({
    id: stage.id,
    label: stage.label,
    value: stageTotals[stage.id].total,
    hue: stage.hue,
    title: `${stage.hint}. Show only ${stage.label}.`,
    active: activeStage === stage.id,
    onClick: () => {
      setSignal(null);
      setStageFilter(activeStage === stage.id ? 'all' : stage.id);
    },
  }));
  // The active stage always keeps a visible pill, so the filter can be seen and cleared.
  const activeStageIndex = stageItems.findIndex((item) => item.active);
  const stagePills =
    activeStageIndex >= STAGE_PILLS_SHOWN
      ? [
          ...stageItems.slice(0, STAGE_PILLS_SHOWN - 1),
          stageItems[activeStageIndex]!,
          ...stageItems.filter(
            (_, index) => index >= STAGE_PILLS_SHOWN - 1 && index !== activeStageIndex,
          ),
        ]
      : stageItems;
  // The export takes one status; Closed spans two, so it exports everything.
  const exportStatuses = PIPELINE_STAGES.find((stage) => stage.id === activeStage)?.statuses;
  const exportStatus = exportStatuses?.length === 1 ? exportStatuses[0] : undefined;
  // Both account exports take the stage filter, so both say which roles they hold.
  const exportScope = exportStatus
    ? `Every ${statusLabel(exportStatus).toLowerCase()} role on your account`
    : 'Every role on your account';

  return (
    <div className="grid gap-3">
      <p className="sr-only" role="status" aria-label="Pipeline action" aria-live="polite">
        {announcement}
      </p>
      <JobsCommandRow
        title="Tracker"
        hue="amber"
        subtitle={
          empty
            ? 'Every role from saved to offer'
            : filtering
              ? `${visible.length} matching ${visible.length === 1 ? 'role' : 'roles'}`
              : pipelineSummary(pipeline.applications, pipeline.counts, snoozed.size)
        }
        stats={
          empty ? null : (
            // On phones the board has its own stage switcher; a stage filter keeps its pills so it can be cleared.
            <FoldedStatPills
              label="Filter by stage"
              items={stagePills}
              max={STAGE_PILLS_SHOWN}
              className={
                prefs.pipelineView === 'board' && activeStage === 'all'
                  ? 'max-md:!hidden'
                  : undefined
              }
            />
          )
        }
        views={
          empty ? null : (
            <JobsSegmented
              label="Pipeline view mode"
              size="sm"
              className="max-2xl:[&_button>span]:sr-only"
              value={prefs.pipelineView}
              options={VIEW_OPTIONS}
              onChange={(pipelineView) => updateUiPrefs({ pipelineView })}
            />
          )
        }
        actions={
          <>
            {canAutoApply || canWrite || !empty ? (
              <MoreMenu className="jobs-cmd-phone-icon">
                {(close) => (
                  <>
                    {canWrite ? (
                      <>
                        <MenuLabel>Add</MenuLabel>
                        <MenuItem
                          icon={FileUp}
                          label="Import from CSV…"
                          hint="Up to 200 roles from a spreadsheet"
                          opensDialog
                          close={close}
                          onClick={() => setImporting(true)}
                        />
                        {tabImport.menuItem(close)}
                        <MenuItem
                          icon={PackagePlus}
                          label="New application kit…"
                          hint="Paste a job description: résumé, cover letter and follow-up"
                          opensDialog
                          close={close}
                          onClick={() => setBuildingKit(true)}
                        />
                      </>
                    ) : null}
                    {signedIn && !privateHidden && (
                      <MenuItem
                        icon={BellRing}
                        label="Follow-up queue"
                        hint="Thank-you notes and nudges that are due"
                        opensDialog
                        close={close}
                        onClick={() => replaceParam('followups', '1')}
                      />
                    )}
                    {!empty && signedIn ? (
                      <>
                        <MenuLabel>Insights</MenuLabel>
                        <MenuItem
                          icon={Activity}
                          label="Pipeline velocity"
                          hint="Time in each stage and reply rate by channel"
                          opensDialog
                          close={close}
                          onClick={() => setVelocityOpen(true)}
                        />
                        <MenuItem
                          icon={BarChart3}
                          label="Weekly report"
                          hint="Applications and study, as CSV or Markdown"
                          opensDialog
                          close={close}
                          onClick={() => setWeeklyReportOpen(true)}
                        />
                      </>
                    ) : null}
                    {!empty ? (
                      <>
                        <MenuLabel>Export</MenuLabel>
                        <MenuItem
                          icon={Download}
                          label="CSV of this view"
                          hint={
                            filtering
                              ? 'The roles that match your filters'
                              : pipeline.hasMore
                                ? `The ${pipeline.applications.length} roles loaded, in this order`
                                : 'Every role on the tracker, in this order'
                          }
                          close={close}
                          onClick={() => downloadTrackerCsv(ordered)}
                        />
                        {prefs.pipelineView === 'table' && pageCount > 1 ? (
                          <MenuItem
                            icon={Download}
                            label="CSV of this page"
                            hint="Only the rows on this page"
                            close={close}
                            onClick={() => downloadTrackerCsv(pageRows)}
                          />
                        ) : null}
                        {signedIn ? (
                          <>
                            <MenuItem
                              icon={Sheet}
                              label="All applications · CSV"
                              hint={exportScope}
                              href={applicationsExportPath('csv', exportStatus)}
                              download="applications.csv"
                              close={close}
                            />
                            <MenuItem
                              icon={Braces}
                              label="All applications · JSON"
                              hint={`${exportScope}, for scripts and backups`}
                              href={applicationsExportPath('json', exportStatus)}
                              download="applications.json"
                              close={close}
                            />
                            <MenuItem
                              icon={FileDown}
                              label="Work search log…"
                              hint="Records for an unemployment claim"
                              opensDialog
                              close={close}
                              onClick={() => setExporting(true)}
                            />
                          </>
                        ) : null}
                      </>
                    ) : null}
                    {signedIn ? (
                      <>
                        <MenuLabel>Apply</MenuLabel>
                        <MenuItem
                          icon={Bot}
                          label={canAutoApply ? 'Open AI Apply' : 'Open AI Apply · Pro'}
                          hint={
                            canAutoApply
                              ? 'Runs, queue, and results'
                              : 'Pro feature · automated applying'
                          }
                          to={JOBS_PATHS.applyAI}
                          close={close}
                        />
                      </>
                    ) : null}
                  </>
                )}
              </MoreMenu>
            ) : null}
            {canWrite ? (
              <button
                type="button"
                className="jobs-btn-hue"
                onClick={openAdd}
                aria-haspopup="dialog"
                aria-label="Add application"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden />
                <span aria-hidden className="sm:hidden">
                  Add
                </span>
                <span aria-hidden className="max-sm:hidden">
                  Add application
                </span>
              </button>
            ) : null}
          </>
        }
      />
      {(() => {
        const accepted = pipeline.applications.find((a) => a.status === 'accepted');
        if (!accepted) return null;
        return (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-good/30 bg-good/10 px-3 py-1.5 text-[length:var(--fs-xs)] text-ink"
          >
            <span className="min-w-0">
              <strong>Offer accepted</strong> · {applicationTitle(accepted)}
              {applicationCompany(accepted) ? ` at ${applicationCompany(accepted)}` : ''}
            </span>
            <Button variant="quiet" size="xs" onClick={() => openApplication(accepted.id)}>
              View offer
            </Button>
          </div>
        );
      })()}
      {!empty || followUps.length > 0 || (signedIn && canWrite && !privateHidden) ? (
        // One toolbar under the command row: find and narrow on the left, upkeep on the right.
        <div className="flex flex-wrap items-center gap-2">
          {!empty ? (
            <label className="relative block min-w-0 max-sm:basis-full sm:w-56">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink3"
                aria-hidden
              />
              <input
                ref={filterRef}
                type="search"
                aria-keyshortcuts="/"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Filter roles, companies…"
                aria-label="Filter applications"
                className="h-8 w-full rounded-[0.625rem] border border-edge bg-panel pl-8 pr-7 text-[length:var(--fs-xs)] text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]"
              />
              {query ? null : (
                <kbd
                  aria-hidden
                  className="jobs-kbd pointer-events-none absolute right-2 top-1/2 -translate-y-1/2"
                >
                  /
                </kbd>
              )}
            </label>
          ) : null}
          {!empty ? (
            <PipelineFilters
              params={searchParams}
              mailEnabled={signedIn && !privateHidden}
              onChange={replaceParam}
              onClear={clearFilters}
            />
          ) : null}
          {!empty || followUps.length > 0 ? (
            <TrackerSignalsMenu
              signal={signal}
              followUpCount={followUpCount}
              staleCount={staleCount}
              onToggleSignal={toggleSignal}
              contactFollowUps={query ? [] : followUps}
              loadedIds={loadedIds}
              onOpenApplication={(id) => openApplication(id)}
              snoozed={snoozedEntries}
              onWake={wake}
              onWakeAll={wakeAll}
            />
          ) : null}
          {!empty ? (
            // The reply-rate pill is a nice-to-have; on phones the toolbar keeps one row of filters.
            <div className="contents max-sm:hidden">
              <TrackerInsights
                applications={pipeline.applications}
                counts={pipeline.counts}
                interviews={interviewEvents}
                partial={pipeline.hasMore}
                signedIn={signedIn}
              />
            </div>
          ) : null}
          {!empty && filtering ? (
            <Button size="xs" variant="quiet" onClick={clearFilters}>
              Clear filters
            </Button>
          ) : null}
          {!empty && pipeline.hasMore ? (
            <span className="text-[length:var(--fs-2xs)] tabular-nums text-ink3">
              {pipeline.loadingMore
                ? 'Loading more…'
                : `${pipeline.applications.length} of ${pipeline.total} loaded`}
            </span>
          ) : null}
          <div className="ml-auto flex items-center gap-1">
            {!empty ? (
              <Button
                size="xs"
                variant="quiet"
                aria-label="Refresh applications"
                title="Refresh applications"
                loading={refreshing}
                onClick={() => {
                  pipeline.reload();
                  setMailRevision((value) => value + 1);
                }}
              >
                {refreshing ? null : <RefreshCw className="h-3.5 w-3.5" aria-hidden />}
              </Button>
            ) : null}
            {signedIn && canWrite && !privateHidden ? <PipelineLifecycleSettings /> : null}
          </div>
        </div>
      ) : null}
      <PipelineFilterSummary params={searchParams} onChange={replaceParam} focusRef={filterRef} />
      {filtering && pipeline.hasMore ? (
        <p className="-mt-1.5 px-1 text-[length:var(--fs-2xs)] text-ink3">
          Filtering the {pipeline.applications.length} loaded of {pipeline.total}.{' '}
          <button
            type="button"
            onClick={pipeline.loadMore}
            disabled={pipeline.loadingMore}
            className="font-medium text-ink hover:underline"
          >
            {pipeline.loadingMore ? 'Loading roles…' : 'Load more roles'}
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
      {pipeline.error ? (
        <Notice
          compact
          badge="Not loaded"
          badgeTone="warning"
          title={
            empty
              ? 'Your applications did not load.'
              : 'Some applications did not load. The ones shown are safe.'
          }
          description={pipeline.error}
          actions={
            <Button size="xs" onClick={empty ? pipeline.reload : pipeline.loadMore}>
              Try again
            </Button>
          }
        />
      ) : null}
      {pipeline.needsRefresh ? (
        <Notice
          compact
          badge="List changed"
          badgeTone="default"
          title="Tracker data changed while this list loaded."
          description="Refresh to reconcile totals, order, and any roles missing from these pages."
          actions={
            <Button size="xs" onClick={pipeline.reload}>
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
          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-ink2">
              Move to
              <select
                defaultValue=""
                aria-label="Bulk move selected applications"
                onChange={(event) => {
                  const status = event.target.value as ApplicationStatus | '';
                  event.currentTarget.value = '';
                  if (status) void bulkMove(selectedVisible, status);
                }}
                className="h-7 rounded-md border border-edge bg-panel px-2 text-[length:var(--fs-xs)] text-ink"
              >
                <option value="" disabled>
                  Pick stage…
                </option>
                <option value="saved">Saved</option>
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
                snoozeApplications(selectedVisible, days);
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
              type="button"
              onClick={() => downloadTrackerCsv(selectedVisible)}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-edge bg-panel px-2 text-[length:var(--fs-xs)] font-medium text-ink2 hover:text-ink"
              title="Download selected applications as CSV"
            >
              <Download className="h-3 w-3" aria-hidden />
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="text-[length:var(--fs-2xs)] font-medium text-ink3 hover:text-ink"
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
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void bulkMove(visible, 'no_response')}
              className="jobs-btn-soft !h-7 !px-2.5 !text-[length:var(--fs-2xs)]"
            >
              Archive all to No response
            </button>
            <button
              type="button"
              onClick={() => snoozeApplications(visible, 7)}
              className="jobs-btn-soft !h-7 !px-2.5 !text-[length:var(--fs-2xs)]"
            >
              Snooze 7d
            </button>
          </div>
        </div>
      ) : null}

      {empty && !pipeline.error ? (
        <FirstRunPanel
          actions={
            <>
              <Button asChild size="sm" variant={canWrite ? 'ghost' : 'primary'}>
                <Link to={JOBS_PATHS.search}>
                  <Search className="h-3.5 w-3.5" aria-hidden />
                  Find jobs
                </Link>
              </Button>
              {canWrite ? (
                <Button size="sm" variant="primary" onClick={openAdd} aria-haspopup="dialog">
                  <Link2 className="h-3.5 w-3.5" aria-hidden />
                  Paste a job link
                </Button>
              ) : null}
            </>
          }
        />
      ) : null}

      {!empty && visible.length === 0 && awake.length === 0 && !filtering ? (
        <JobsEmptyState
          art="board"
          title="Every application is snoozed"
          hint={`The next one comes back ${formatWake(snoozedEntries[0]?.until ?? '')}.`}
          actions={
            <Button size="sm" onClick={wakeAll}>
              Wake all now
            </Button>
          }
          className="jobs-card py-6"
        />
      ) : !empty && visible.length === 0 ? (
        <JobsEmptyState
          art="board"
          title={
            query
              ? `No applications match “${query}”`
              : signal === 'follow-up'
                ? 'No applications need a follow-up'
                : signal === 'stale'
                  ? 'No stale applications'
                  : 'No applications in this stage'
          }
          hint={
            query
              ? 'Try a different role, company, or location.'
              : 'Try another filter or view all applications.'
          }
          actions={
            <Button size="sm" onClick={clearFilters}>
              Clear filter
            </Button>
          }
          className="jobs-card py-6"
        />
      ) : !empty ? (
        <div ref={listRef} className="min-w-0 scroll-mt-20">
          {prefs.pipelineView === 'table' ? (
            <PipelineTable
              applications={pageRows}
              interviews={nextInterviews}
              mail={applicationMail}
              sort={tableSort}
              onSortChange={setTableSort}
              selectedId={selectedId}
              selectedIds={selectedIds}
              canMove={canWrite}
              onToggleSelect={(id) =>
                setSelectedIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                })
              }
              onToggleAll={(checked) =>
                setSelectedIds(checked ? new Set(pageRows.map((app) => app.id)) : new Set())
              }
              onOpen={openApplication}
              onMoveToStage={moveToStage}
              onMoveStatus={(app, status) => void move(app, status)}
              onAIApply={signedIn && canWrite ? handleQuickAIApplyClick : undefined}
              aiApplyProLocked={!canAutoApply}
              onSnooze={canWrite ? snoozeApplication : undefined}
              aiQueuedAppIds={aiQueuedAppIds}
              aiApplyingAppId={aiApplyingAppId}
            />
          ) : (
            <PipelineBoard
              preferredStage={activeStage === 'all' ? undefined : activeStage}
              showPeripheral={expandedBoard}
              onTogglePeripheral={() => {
                setShowPeripheral(!expandedBoard);
                if (activeStage === 'saved' || activeStage === 'closed') setStageFilter('all');
              }}
              applications={visible}
              interviews={nextInterviews}
              mail={applicationMail}
              counts={filtering ? undefined : awakeCounts}
              selectedId={selectedId}
              canMove={canWrite}
              onOpen={openApplication}
              onMoveToStage={moveToStage}
              onAIApply={signedIn && canWrite ? handleQuickAIApplyClick : undefined}
              aiApplyProLocked={!canAutoApply}
              onSnooze={canWrite ? snoozeApplication : undefined}
              aiQueuedAppIds={aiQueuedAppIds}
              aiApplyingAppId={aiApplyingAppId}
            />
          )}
        </div>
      ) : null}

      {!empty && prefs.pipelineView === 'table' ? (
        <PipelinePagination
          page={currentPage}
          pageSize={pageSize}
          total={pageTotal}
          shown={pageRows.length}
          loading={pipeline.loadingMore}
          onPage={setPage}
          onPageSize={(size) => {
            replaceParam('size', String(size));
            setSelectedIds(new Set());
          }}
        />
      ) : null}

      {adding ? (
        <QuickAddDialog
          signedIn={signedIn}
          canAIApply={signedIn && canWrite && canAutoApply}
          onAddJob={pipeline.addJob}
          onAddUrl={pipeline.addUrl}
          onClose={() => setAdding(false)}
          onDone={(message, tone = 'good') => {
            setAdding(false);
            push(message, tone);
            void pipeline.reload();
          }}
        />
      ) : null}

      {buildingKit ? (
        <NewKitDialog onClose={() => setBuildingKit(false)} onCreated={() => pipeline.reload()} />
      ) : null}

      {tabImport.dialog}

      {importing ? (
        <CsvImportDialog
          onAddJob={pipeline.addJob}
          onAddUrl={pipeline.addUrl}
          onLookupTracked={pipeline.trackedStatuses}
          onClose={() => setImporting(false)}
          onDone={({ imported, skipped, failed }) => {
            setImporting(false);
            const parts = [`Imported ${imported} ${imported === 1 ? 'role' : 'roles'}`];
            if (skipped) parts.push(`skipped ${skipped}`);
            if (failed) parts.push(`${failed} not added`);
            push(`${parts.join(', ')}.`, imported > 0 ? 'good' : 'info');
          }}
        />
      ) : null}

      {selected && !dockInStudio ? (
        <ApplicationDetail
          app={selected}
          interview={nextInterviews.get(selected.id)}
          nav={
            selectedIndex >= 0 && navIds.length > 1
              ? { index: selectedIndex, total: navIds.length, onStep: stepApplication }
              : undefined
          }
          signedIn={signedIn}
          canWrite={canWrite}
          otherOpenCount={otherOpenCount}
          onClose={() => openApplication(null)}
          onMove={(status) => void move(selected, status)}
          onReviewed={pipeline.reload}
          onOfferAccepted={pipeline.reload}
          onSaveNotes={(notes, base) => pipeline.patch(selected.id, { notes }, base)}
          onPatch={(patch, base) => pipeline.patch(selected.id, patch, base)}
          onRemove={() => pipeline.remove(selected.id)}
        />
      ) : null}

      {conflicts.dialog}

      {exporting ? (
        <Suspense fallback={null}>
          <WorkSearchExportDialog signedIn={signedIn} onClose={() => setExporting(false)} />
        </Suspense>
      ) : null}

      {velocityOpen ? (
        <Suspense fallback={null}>
          <PipelineVelocityDialog open={velocityOpen} onClose={() => setVelocityOpen(false)} />
        </Suspense>
      ) : null}

      {followUpsOpen && signedIn && !privateHidden ? (
        <Suspense fallback={null}>
          <FollowUpQueueDialog
            open={followUpsOpen}
            onClose={() => replaceParam('followups', null)}
            onOpenApplication={(id) => openApplication(id)}
          />
        </Suspense>
      ) : null}

      {weeklyReportOpen ? (
        <Suspense fallback={null}>
          <WeeklyCareerReportDialog
            open={weeklyReportOpen}
            onClose={() => setWeeklyReportOpen(false)}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
