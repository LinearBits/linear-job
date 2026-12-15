import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookmarkPlus,
  CheckSquare,
  Columns3,
  Download,
  GitCompareArrows,
  List,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { Button } from '@linearbits/shared/ui/formControls';
import { Pager } from '@linearbits/shared/ui/Pager';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { triggerDownload } from '@jobs/shell/hub/resume-lab/applicantKitExport';
import { Tooltip } from '@linearbits/design/components';
import { track } from '@/lib/analytics/track';
import { useMediaQuery } from '@/lib/utils/useMediaQuery';
import {
  APPLICANT_STAGES,
  assignEmployerApplicant,
  listEmployerApplicants,
  listEmployerJobs,
  listEmployerMembers,
  updateEmployerApplicantStage,
  type ApplicantStage,
  type ApplicantSummary,
  type EmployerJob,
  type EmployerMembership,
  type EmployerOrganization,
} from '@jobs/platform/api/employerApi';
import {
  EmptyState,
  EmployerPageHeader,
  EmployerPanel,
  ErrorState,
  InlineAlert,
  LoadingState,
  Monogram,
  roleTitle,
  StageDot,
  UpdatingNote,
  compactError,
  compactInputClass,
  filterChipClass,
  formatEmployerDate,
  isVerified,
  segmentClass,
  segmentTrackClass,
  statusColor,
} from './employerUi';
import { buildCandidatesCsv } from './employerIntelligence';
import {
  loadCandidateViews,
  saveCandidateViews,
  type CandidateSavedView,
} from './employerPreferences';
import type { EmployerWorkspaceRoute } from './types';
import {
  applicantId,
  applyTriageFilter,
  CANDIDATE_BOARD_LIMIT,
  CANDIDATE_PAGE_SIZE,
  confirmFinalStage,
  isTerminalStage,
  STAGE_LABELS,
  type TriageFilter,
} from './employerCandidatesHelpers';
import { CandidateDetailDrawer } from './CandidateDetailDrawer';
import { useSettledSearch } from './useSettledSearch';
import { CandidateCompareDialog } from './CandidateCompareDialog';

const FORWARD_STAGES: readonly ApplicantStage[] = [
  'new',
  'screening',
  'interview',
  'offer',
  'hired',
];

/** One product event per decision: rejections, and moves further down the pipeline. */
function trackStageChange(from: ApplicantStage, to: ApplicantStage) {
  if (to === 'rejected') track('jobs_candidate_reject');
  else if (FORWARD_STAGES.indexOf(to) > FORWARD_STAGES.indexOf(from)) {
    track('jobs_candidate_advance');
  }
}

export function EmployerCandidates({
  organization,
  onRouteChange,
  refreshVersion = 0,
  initialJobId = '',
  initialApplicantId,
  onApplicantOpened,
  onOpenConversation,
}: {
  organization: EmployerOrganization;
  onRouteChange?: (route: EmployerWorkspaceRoute) => void;
  refreshVersion?: number;
  /** Opens filtered to one role (the Roles page's applicant count links here). */
  initialJobId?: string;
  /** Opens this candidate's drawer (a deep link from the ERP's recruitment pipeline). */
  initialApplicantId?: string | null | undefined;
  /** The deep-linked candidate was opened, so the link can be dropped from the URL. */
  onApplicantOpened?: ((applicantId: string) => void) | undefined;
  /** Opens the candidate's conversation in the Hiring inbox. */
  onOpenConversation?: (threadId: string) => void;
}) {
  const narrow = useMediaQuery('(max-width: 767px)');
  const [applicants, setApplicants] = useState<ApplicantSummary[]>([]);
  const [totalApplicants, setTotalApplicants] = useState(0);
  const [jobs, setJobs] = useState<EmployerJob[]>([]);
  const [members, setMembers] = useState<EmployerMembership[]>([]);
  const [jobsLoadError, setJobsLoadError] = useState('');
  const [membersLoadError, setMembersLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  // Trimmed, so a space typed between words neither refetches nor clears the selection.
  const { query, search, setQuery, searchNow } = useSettledSearch();
  const [jobId, setJobId] = useState(initialJobId);
  const [stageFilter, setStageFilter] = useState<ApplicantStage | ''>('');
  const [assigneeId, setAssigneeId] = useState('');
  // Selection survives paging, so it keeps each picked row, not just its id:
  // Export and Compare need rows that are no longer on screen.
  const [selected, setSelected] = useState<ReadonlyMap<string, ApplicantSummary>>(() => new Map());
  const [chosenLayout, setChosenLayout] = useState<'board' | 'list' | null>(null);
  const layout = chosenLayout ?? (narrow ? 'list' : 'board');
  const pageScope = `${organization.id}|${layout}|${jobId}|${stageFilter}|${assigneeId}|${search}`;
  const [pageState, setPageState] = useState({ scope: pageScope, value: 0 });
  const page = pageState.scope === pageScope ? pageState.value : 0;
  const setPage = useCallback(
    (next: number) => setPageState({ scope: pageScope, value: next }),
    [pageScope],
  );
  const applicantAbortRef = useRef<AbortController | null>(null);
  const [savedViews, setSavedViews] = useState<CandidateSavedView[]>([]);
  const [activeViewId, setActiveViewId] = useState('');
  const [showCompare, setShowCompare] = useState(false);
  const [draggedId, setDraggedId] = useState('');
  const [dragOverStage, setDragOverStage] = useState<ApplicantStage | ''>('');
  const [moveAnnouncement, setMoveAnnouncement] = useState('');
  const [mutating, setMutating] = useState('');
  const [actionError, setActionError] = useState('');
  const [detailId, setDetailId] = useState(() => initialApplicantId?.trim() ?? '');
  const [focusedCandidateId, setFocusedCandidateId] = useState('');
  const [triageFilter, setTriageFilter] = useState<TriageFilter>('all');
  const applicantRequestRef = useRef(0);
  const hasLoadedRef = useRef(false);
  // Ids already subtracted from totalApplicants (filtered out of view) so a
  // repeat replaceApplicant for the same id (optimistic move + server echo, and
  // StrictMode's double-invoked updaters) can't double-decrement the total.
  const countedOutRef = useRef(new Set<string>());
  const referenceRequestRef = useRef(0);
  const verified = isVerified(organization);
  const assignable = useMemo(() => members.filter((member) => member.profileId), [members]);

  const loadReferenceData = useCallback(async () => {
    const requestId = ++referenceRequestRef.current;
    if (!verified) {
      setJobs([]);
      setMembers([]);
      setJobsLoadError('');
      setMembersLoadError('');
      return;
    }
    const [jobsResult, membersResult] = await Promise.allSettled([
      listEmployerJobs(organization.id),
      listEmployerMembers(organization.id),
    ]);
    if (requestId !== referenceRequestRef.current) return;
    if (jobsResult.status === 'fulfilled') {
      setJobs(jobsResult.value);
      setJobsLoadError('');
    } else {
      setJobsLoadError(compactError(jobsResult.reason));
    }
    if (membersResult.status === 'fulfilled') {
      setMembers(membersResult.value);
      setMembersLoadError('');
    } else {
      setMembersLoadError(compactError(membersResult.reason));
    }
  }, [organization.id, verified]);

  const filters = useMemo(
    () => ({
      ...(jobId ? { jobId } : {}),
      ...(stageFilter ? { stage: stageFilter } : {}),
      ...(assigneeId ? { assigneeId } : {}),
      ...(search ? { q: search } : {}),
    }),
    [assigneeId, jobId, search, stageFilter],
  );

  const loadApplicants = useCallback(
    async (externalSignal?: AbortSignal) => {
      applicantAbortRef.current?.abort();
      const ctrl = new AbortController();
      applicantAbortRef.current = ctrl;
      if (externalSignal) {
        if (externalSignal.aborted) ctrl.abort();
        else externalSignal.addEventListener('abort', () => ctrl.abort(), { once: true });
      }
      const requestId = ++applicantRequestRef.current;
      countedOutRef.current = new Set();
      if (hasLoadedRef.current) setRefreshing(true);
      else setLoading(true);
      setError('');
      if (!verified) {
        setApplicants([]);
        setTotalApplicants(0);
        setLoading(false);
        setRefreshing(false);
        return;
      }
      try {
        const result = await listEmployerApplicants(
          organization.id,
          layout === 'board'
            ? { ...filters, limit: CANDIDATE_BOARD_LIMIT, offset: 0, signal: ctrl.signal }
            : {
                ...filters,
                limit: CANDIDATE_PAGE_SIZE,
                offset: page * CANDIDATE_PAGE_SIZE,
                signal: ctrl.signal,
              },
        );
        if (ctrl.signal.aborted || requestId !== applicantRequestRef.current) return;
        setApplicants(result.items);
        setTotalApplicants(result.total);
        hasLoadedRef.current = true;
      } catch (nextError) {
        if (!ctrl.signal.aborted && requestId === applicantRequestRef.current) {
          setError(compactError(nextError));
        }
      } finally {
        if (!ctrl.signal.aborted && requestId === applicantRequestRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [filters, layout, organization.id, page, verified],
  );

  useEffect(() => {
    void loadReferenceData();
  }, [loadReferenceData, refreshVersion]);

  useEffect(() => {
    const ctrl = new AbortController();
    void loadApplicants(ctrl.signal);
    return () => ctrl.abort();
  }, [loadApplicants, refreshVersion]);

  // Clear selections when the filter set actually changes — but not on mere
  // pagination or a board/list layout switch, which must preserve picks.
  useEffect(() => {
    setSelected(new Map());
  }, [filters, organization.id]);

  useEffect(() => {
    setSavedViews(loadCandidateViews(organization.id));
    setActiveViewId('');
  }, [organization.id]);

  useEffect(() => {
    if (!activeViewId) return;
    const active = savedViews.find((view) => view.id === activeViewId);
    if (
      !active ||
      active.query !== query ||
      active.jobId !== jobId ||
      active.stage !== stageFilter ||
      active.assigneeId !== assigneeId
    ) {
      setActiveViewId('');
    }
  }, [activeViewId, assigneeId, jobId, query, savedViews, stageFilter]);

  const replaceApplicant = useCallback(
    (next: ApplicantSummary) => {
      const id = applicantId(next);
      setSelected((current) => {
        const picked = current.get(id);
        return picked ? new Map(current).set(id, { ...picked, ...next }) : current;
      });
      const outsideFilter =
        (jobId && next.jobId !== jobId) ||
        (stageFilter && next.stage !== stageFilter) ||
        (assigneeId && next.assigneeProfileId !== assigneeId);
      if (outsideFilter) {
        if (!countedOutRef.current.has(id)) {
          countedOutRef.current.add(id);
          setTotalApplicants((current) => Math.max(0, current - 1));
        }
        setApplicants((current) => current.filter((applicant) => applicantId(applicant) !== id));
        return;
      }
      // A row counted out earlier (an optimistic move now rolled back) comes back.
      if (countedOutRef.current.delete(id)) setTotalApplicants((current) => current + 1);
      setApplicants((current) =>
        current.some((applicant) => applicantId(applicant) === id)
          ? current.map((applicant) =>
              applicantId(applicant) === id ? { ...applicant, ...next } : applicant,
            )
          : [next, ...current],
      );
    },
    [assigneeId, jobId, stageFilter],
  );

  const movingIdsRef = useRef(new Set<string>());
  const moveApplicant = useCallback(
    async (current: ApplicantSummary, stage: ApplicantStage): Promise<ApplicantSummary | null> => {
      const id = applicantId(current);
      if (current.stage === stage) return null;
      if (isTerminalStage(current.stage)) {
        setActionError(
          `${current.candidateName}'s ${STAGE_LABELS[current.stage].toLowerCase()} application is final and cannot be reopened.`,
        );
        return null;
      }
      // One move per card at a time: a second drag raced the first on the
      // server and a late rollback could show a stage the server never kept.
      if (movingIdsRef.current.has(id)) return null;
      if (!confirmFinalStage(stage, current.candidateName)) return null;
      movingIdsRef.current.add(id);
      setMutating(`stage:${id}`);
      setActionError('');
      // Move the card at once; put it back if the server refuses.
      replaceApplicant({ ...current, stage });
      try {
        const saved = await updateEmployerApplicantStage(organization.id, id, stage);
        replaceApplicant(saved);
        trackStageChange(current.stage, stage);
        setMoveAnnouncement(`Moved ${current.candidateName} to ${STAGE_LABELS[stage]}.`);
        return saved;
      } catch (nextError) {
        replaceApplicant(current);
        setActionError(compactError(nextError));
        return null;
      } finally {
        movingIdsRef.current.delete(id);
        setMutating((value) => (value === `stage:${id}` ? '' : value));
      }
    },
    [organization.id, replaceApplicant],
  );

  const assignApplicant = useCallback(
    async (current: ApplicantSummary, profileId: string): Promise<ApplicantSummary | null> => {
      const id = applicantId(current);
      setMutating(`assign:${id}`);
      setActionError('');
      try {
        const saved = await assignEmployerApplicant(organization.id, id, profileId || null);
        replaceApplicant(saved);
        return saved;
      } catch (nextError) {
        setActionError(compactError(nextError));
        return null;
      } finally {
        setMutating('');
      }
    },
    [organization.id, replaceApplicant],
  );

  async function bulkMove(stage: ApplicantStage) {
    const ids = selectedApplicants.map(applicantId);
    if (!ids.length) return;
    const terminalApplicant = selectedApplicants.find((applicant) =>
      isTerminalStage(applicant.stage),
    );
    if (terminalApplicant) {
      setActionError(
        `${terminalApplicant.candidateName}'s ${STAGE_LABELS[terminalApplicant.stage].toLowerCase()} application is final. Remove final-stage candidates from the selection first.`,
      );
      return;
    }
    if (
      !confirmFinalStage(stage, `${ids.length} selected applicant${ids.length === 1 ? '' : 's'}`)
    ) {
      return;
    }
    setMutating('bulk');
    setActionError('');
    const before = new Map(
      selectedApplicants.map((applicant) => [applicantId(applicant), applicant.stage]),
    );
    // allSettled: one refused move (a final-stage candidate on a page not loaded
    // here) must not abort the batch. Apply the rest and report the count.
    const results = await Promise.allSettled(
      ids.map((id) => updateEmployerApplicantStage(organization.id, id, stage)),
    );
    for (const result of results) {
      if (result.status !== 'fulfilled') continue;
      replaceApplicant(result.value);
      const from = before.get(applicantId(result.value));
      if (from) trackStageChange(from, stage);
    }
    const failed = results.filter((result) => result.status === 'rejected').length;
    setMutating('');
    if (failed > 0) {
      setActionError(
        `${failed} of ${ids.length} couldn’t be moved (some may be in a final stage). The list was refreshed.`,
      );
      await loadApplicants();
    } else {
      setSelected(new Map());
      setMoveAnnouncement(
        `Moved ${ids.length} ${ids.length === 1 ? 'candidate' : 'candidates'} to ${STAGE_LABELS[stage]}.`,
      );
    }
  }

  async function bulkAssign(profileId: string) {
    const ids = Array.from(selected.keys());
    if (!ids.length) return;
    setMutating('bulk-assign');
    setActionError('');
    try {
      const updated = await Promise.all(
        ids.map((id) => assignEmployerApplicant(organization.id, id, profileId || null)),
      );
      updated.forEach(replaceApplicant);
      setSelected(new Map());
    } catch (nextError) {
      setActionError(
        `${compactError(nextError)} Some owners may have changed; the list was refreshed.`,
      );
      await loadApplicants();
    } finally {
      setMutating('');
    }
  }

  const visibleApplicants = useMemo(
    () => applyTriageFilter(applicants, triageFilter),
    [applicants, triageFilter],
  );

  const grouped = useMemo(
    () =>
      Object.fromEntries(
        APPLICANT_STAGES.map((stage) => [
          stage,
          visibleApplicants.filter((applicant) => applicant.stage === stage),
        ]),
      ) as Record<ApplicantStage, ApplicantSummary[]>,
    [visibleApplicants],
  );
  const selectedApplicants = useMemo(() => {
    const loaded = new Map(applicants.map((applicant) => [applicantId(applicant), applicant]));
    return Array.from(selected, ([id, picked]) => loaded.get(id) ?? picked);
  }, [applicants, selected]);
  const hasFilters = Boolean(query || jobId || stageFilter || assigneeId);

  const deepLinkedApplicantRef = useRef(initialApplicantId?.trim() ?? '');
  useEffect(() => {
    const id = deepLinkedApplicantRef.current;
    if (!id) return;
    deepLinkedApplicantRef.current = '';
    onApplicantOpened?.(id);
  }, [onApplicantOpened]);

  // j/k walk the cards in the order they read: column by column on the board.
  const keyboardOrder = useMemo(
    () =>
      layout === 'board' ? APPLICANT_STAGES.flatMap((stage) => grouped[stage]) : visibleApplicants,
    [grouped, layout, visibleApplicants],
  );

  useEffect(() => {
    if (!verified || loading || !keyboardOrder.length || detailId || showCompare) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === 'j' || event.key === 'k') {
        event.preventDefault();
        const currentIndex = keyboardOrder.findIndex((a) => applicantId(a) === focusedCandidateId);
        const nextIndex =
          event.key === 'j'
            ? currentIndex < 0
              ? 0
              : Math.min(keyboardOrder.length - 1, currentIndex + 1)
            : currentIndex < 0
              ? 0
              : Math.max(0, currentIndex - 1);
        const nextApplicant = keyboardOrder[nextIndex];
        if (nextApplicant) setFocusedCandidateId(applicantId(nextApplicant));
      } else if (event.key === 'Enter' && focusedCandidateId) {
        if (target?.tagName === 'BUTTON' || target?.tagName === 'A') return;
        const found = keyboardOrder.find((a) => applicantId(a) === focusedCandidateId);
        if (found) {
          event.preventDefault();
          setDetailId(applicantId(found));
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [keyboardOrder, detailId, focusedCandidateId, loading, showCompare, verified]);

  // j/k move a highlight; keep it on screen in both layouts.
  useEffect(() => {
    if (!focusedCandidateId) return;
    const row = Array.from(document.querySelectorAll<HTMLElement>('[data-candidate-id]')).find(
      (element) => element.dataset.candidateId === focusedCandidateId,
    );
    row?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [focusedCandidateId]);

  function toggleSelected(applicant: ApplicantSummary, checked: boolean) {
    setSelected((current) => {
      const next = new Map(current);
      if (checked) next.set(applicantId(applicant), applicant);
      else next.delete(applicantId(applicant));
      return next;
    });
  }

  function selectShown() {
    setSelected((current) => {
      const next = new Map(current);
      for (const applicant of visibleApplicants) next.set(applicantId(applicant), applicant);
      return next;
    });
  }

  function applySavedView(viewId: string) {
    setActiveViewId(viewId);
    const view = savedViews.find((item) => item.id === viewId);
    if (!view) return;
    searchNow(view.query);
    setJobId(view.jobId);
    setStageFilter(view.stage);
    setAssigneeId(view.assigneeId);
  }

  function saveCurrentView(rawName: string) {
    const name = rawName.trim();
    if (!name) return;
    // randomUUID exists only in secure contexts; a self-hosted http install has none.
    const id =
      typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `view-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const next = saveCandidateViews(organization.id, [
      { id, name, query, jobId, stage: stageFilter, assigneeId },
      ...savedViews.filter((view) => view.name.toLowerCase() !== name.toLowerCase()),
    ]);
    setSavedViews(next);
    setActiveViewId(id);
  }

  function deleteView(viewId: string) {
    setSavedViews(
      saveCandidateViews(
        organization.id,
        savedViews.filter((view) => view.id !== viewId),
      ),
    );
    if (viewId === activeViewId) setActiveViewId('');
  }

  function downloadCsv(items: ApplicantSummary[]) {
    if (!items.length) return;
    const blob = new Blob([`\uFEFF${buildCandidatesCsv(items)}`], {
      type: 'text/csv;charset=utf-8',
    });
    triggerDownload(
      blob,
      `${organization.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'hiring'}-candidates.csv`,
    );
  }

  // The whole filtered pipeline, not just the loaded page — bounded so a very
  // large pipeline cannot loop forever.
  async function exportAll() {
    setMutating('export-all');
    setActionError('');
    try {
      const all: ApplicantSummary[] = [];
      let offset = 0;
      while (offset < 5000) {
        const result = await listEmployerApplicants(organization.id, {
          ...filters,
          limit: CANDIDATE_PAGE_SIZE,
          offset,
        });
        all.push(...result.items);
        if (all.length >= result.total || result.items.length === 0) break;
        offset += result.items.length;
      }
      // The Unassigned / Waiting 7d+ toggles filter on screen only; the file matches the screen.
      downloadCsv(applyTriageFilter(all, triageFilter));
    } catch (nextError) {
      setActionError(compactError(nextError));
    } finally {
      setMutating('');
    }
  }

  const memberOptions = assignable.map((member) => (
    <option key={member.id} value={member.profileId ?? ''}>
      {member.displayName || member.email || 'Team member'}
    </option>
  ));

  const stageSelect = (applicant: ApplicantSummary, className: string) => {
    const id = applicantId(applicant);
    const terminal = isTerminalStage(applicant.stage);
    return (
      <span className="relative flex min-w-0">
        <span
          aria-hidden
          className="pointer-events-none absolute left-2 top-1/2 size-1.5 -translate-y-1/2 rounded-full bg-ink3/50"
          style={
            statusColor(applicant.stage) ? { background: statusColor(applicant.stage) } : undefined
          }
        />
        <select
          aria-label={`Stage for ${applicant.candidateName}${terminal ? ' (final)' : ''}`}
          className={cn(className, 'pl-5')}
          value={applicant.stage}
          disabled={mutating === `stage:${id}` || terminal}
          onChange={(event) => void moveApplicant(applicant, event.target.value as ApplicantStage)}
        >
          {APPLICANT_STAGES.map((stage) => (
            <option key={stage} value={stage}>
              {STAGE_LABELS[stage]}
            </option>
          ))}
        </select>
      </span>
    );
  };

  const compareHint =
    selectedApplicants.length > 4
      ? 'Compare up to four candidates at a time'
      : selectedApplicants.length < 2
        ? 'Select two to four candidates to compare'
        : 'Compare the selected candidates';

  return (
    <div className="grid gap-3">
      <EmployerPageHeader
        title="Candidates"
        action={
          <>
            <UpdatingNote active={refreshing} />
            {verified ? (
              <>
                <div className={segmentTrackClass} role="group" aria-label="Layout">
                  {(
                    [
                      ['board', 'Board layout', Columns3],
                      ['list', 'List layout', List],
                    ] as const
                  ).map(([value, label, Icon]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={layout === value}
                      aria-label={label}
                      onClick={() => setChosenLayout(value)}
                      className={cn(
                        'grid size-7 place-items-center max-sm:size-9',
                        segmentClass(layout === value),
                      )}
                    >
                      <Icon className="size-3.5" aria-hidden />
                    </button>
                  ))}
                </div>
                <MoreMenu label="More candidate actions" iconOnly hue="sky">
                  {(close) => (
                    <>
                      <MenuItem
                        icon={CheckSquare}
                        label="Select shown"
                        hint="Pick everyone on this page"
                        disabled={!visibleApplicants.length}
                        close={close}
                        onClick={selectShown}
                      />
                      <MenuItem
                        icon={Download}
                        label={
                          mutating === 'export-all'
                            ? 'Exporting…'
                            : `Export CSV${totalApplicants && triageFilter === 'all' ? ` (${totalApplicants})` : ''}`
                        }
                        hint="Every candidate matching these filters"
                        disabled={!totalApplicants || mutating === 'export-all'}
                        close={close}
                        onClick={() => void exportAll()}
                      />
                    </>
                  )}
                </MoreMenu>
              </>
            ) : null}
          </>
        }
      />

      {!verified ? (
        <EmployerPanel>
          <EmptyState
            art="lock"
            title="Verify your company to review candidates"
            description="Applications unlock after domain or manual verification, so candidate data stays tied to a confirmed company."
            action={
              onRouteChange ? (
                <Button variant="primary" onClick={() => onRouteChange('settings')}>
                  Verify company
                </Button>
              ) : undefined
            }
          />
        </EmployerPanel>
      ) : null}

      {verified ? (
        <>
          {/* One flat toolbar. The board's columns are the stages, so the stage
              chips only show in the list layout. */}
          <div className="grid gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <label className="relative min-w-[12rem] flex-1 max-sm:basis-full">
                <span className="sr-only">Search candidates</span>
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
                  aria-hidden
                />
                <input
                  className={cn(compactInputClass, 'pl-8')}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') searchNow(query);
                  }}
                  placeholder="Search candidates"
                />
              </label>
              <label className="min-w-0 max-sm:basis-[calc(50%-0.1875rem)] sm:w-52">
                <span className="sr-only">Filter by role</span>
                <select
                  className={compactInputClass}
                  value={jobId}
                  onChange={(event) => setJobId(event.target.value)}
                >
                  <option value="">All roles</option>
                  {jobs.map((job) => (
                    <option key={job.id} value={job.id}>
                      {roleTitle(job.title)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0 max-sm:basis-[calc(50%-0.1875rem)] sm:w-40">
                <span className="sr-only">Filter by owner</span>
                <select
                  className={compactInputClass}
                  value={assigneeId}
                  onChange={(event) => setAssigneeId(event.target.value)}
                >
                  <option value="">All owners</option>
                  {memberOptions}
                </select>
              </label>
              <span
                data-testid="employer-candidate-triage-chips"
                className="flex flex-wrap items-center gap-1"
              >
                {(
                  [
                    ['unassigned', 'Unassigned'],
                    ['stale', 'Waiting 7d+'],
                  ] as const
                ).map(([id, label]) => {
                  const active = triageFilter === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setTriageFilter(active ? 'all' : id)}
                      className={filterChipClass(active)}
                    >
                      {label}
                    </button>
                  );
                })}
                {layout === 'board' && stageFilter ? (
                  <button
                    type="button"
                    aria-label={`Clear the ${STAGE_LABELS[stageFilter]} stage filter`}
                    onClick={() => setStageFilter('')}
                    className={filterChipClass(true)}
                  >
                    <StageDot stage={stageFilter} />
                    {STAGE_LABELS[stageFilter]}
                    <X className="size-3" aria-hidden />
                  </button>
                ) : null}
              </span>
              <SavedViewsMenu
                views={savedViews}
                activeViewId={activeViewId}
                canSave={hasFilters}
                onApply={applySavedView}
                onSave={saveCurrentView}
                onDelete={deleteView}
              />
            </div>
            {layout === 'list' ? (
              <div
                role="group"
                aria-label="Quick stage filters"
                className="flex items-center gap-1 max-sm:-mx-3 max-sm:overflow-x-auto max-sm:px-3 max-sm:[scrollbar-width:none] sm:flex-wrap"
              >
                <button
                  type="button"
                  aria-pressed={stageFilter === ''}
                  onClick={() => setStageFilter('')}
                  className={cn(filterChipClass(stageFilter === ''), 'shrink-0')}
                >
                  All stages
                </button>
                {APPLICANT_STAGES.map((stage) => {
                  const active = stageFilter === stage;
                  return (
                    <button
                      key={stage}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setStageFilter(active ? '' : stage)}
                      className={cn(filterChipClass(active), 'shrink-0')}
                    >
                      <StageDot stage={stage} />
                      {STAGE_LABELS[stage]}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          {jobsLoadError || membersLoadError ? (
            <InlineAlert
              tone="warn"
              action={
                <Button size="xs" variant="quiet" onClick={() => void loadReferenceData()}>
                  Retry
                </Button>
              }
            >
              {jobsLoadError ? `Role filters are unavailable: ${jobsLoadError}` : null}
              {jobsLoadError && membersLoadError ? ' ' : null}
              {membersLoadError ? `Owners are unavailable: ${membersLoadError}` : null}
            </InlineAlert>
          ) : null}

          {selected.size ? (
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--jobs-hairline)] bg-panel px-3 py-1.5">
              <span className="mr-auto flex items-center gap-1 text-xs text-ink2">
                <span className="font-semibold tabular-nums text-ink">{selected.size}</span>
                selected
              </span>
              <Tooltip label={compareHint}>
                <Button
                  size="xs"
                  variant="quiet"
                  aria-disabled={selectedApplicants.length < 2 || selectedApplicants.length > 4}
                  onClick={() => {
                    if (selectedApplicants.length >= 2 && selectedApplicants.length <= 4) {
                      setShowCompare(true);
                    }
                  }}
                >
                  <GitCompareArrows className="size-3.5" aria-hidden />
                  Compare
                </Button>
              </Tooltip>
              <Button size="xs" variant="quiet" onClick={() => downloadCsv(selectedApplicants)}>
                <Download className="size-3.5" aria-hidden />
                Export
              </Button>
              <label className="flex items-center gap-1.5 text-xs text-ink3">
                Owner
                <select
                  className={cn(compactInputClass, 'w-auto')}
                  defaultValue=""
                  disabled={mutating === 'bulk-assign'}
                  onChange={(event) => {
                    void bulkAssign(
                      event.target.value === '__unassigned__' ? '' : event.target.value,
                    );
                    event.target.value = '';
                  }}
                >
                  <option value="" disabled>
                    Choose
                  </option>
                  <option value="__unassigned__">Unassigned</option>
                  {memberOptions}
                </select>
              </label>
              <label className="flex items-center gap-1.5 text-xs text-ink3">
                Move to
                <select
                  className={cn(compactInputClass, 'w-auto')}
                  defaultValue=""
                  disabled={mutating === 'bulk'}
                  onChange={(event) => {
                    const value = event.target.value as ApplicantStage;
                    if (value) void bulkMove(value);
                    event.target.value = '';
                  }}
                >
                  <option value="" disabled>
                    Choose
                  </option>
                  {APPLICANT_STAGES.map((stage) => (
                    <option key={stage} value={stage}>
                      {STAGE_LABELS[stage]}
                    </option>
                  ))}
                </select>
              </label>
              <Button variant="quiet" size="xs" onClick={() => setSelected(new Map())}>
                Clear
              </Button>
            </div>
          ) : null}

          {actionError ? <InlineAlert>{actionError}</InlineAlert> : null}
          <p className="sr-only" role="status" aria-live="polite">
            {moveAnnouncement}
          </p>
          {loading ? <LoadingState label="Loading candidates" /> : null}
          {!loading && error ? (
            <ErrorState message={error} onRetry={() => void loadApplicants()} />
          ) : null}
          {!loading && !error && !applicants.length ? (
            <EmployerPanel>
              <EmptyState
                inline={hasFilters}
                art={hasFilters ? 'search' : 'hiring'}
                title={hasFilters ? 'No candidates match' : 'No candidates yet'}
                description={
                  hasFilters
                    ? 'Clear a filter to see the rest of your pipeline.'
                    : 'Engineers who apply to your published roles on LinearBits appear here.'
                }
                action={
                  hasFilters ? (
                    <Button
                      size="xs"
                      onClick={() => {
                        searchNow('');
                        setJobId('');
                        setStageFilter('');
                        setAssigneeId('');
                      }}
                    >
                      Clear filters
                    </Button>
                  ) : onRouteChange ? (
                    <Button size="xs" onClick={() => onRouteChange('jobs')}>
                      Review your roles
                    </Button>
                  ) : undefined
                }
              />
            </EmployerPanel>
          ) : null}
          {!loading && !error && applicants.length && !visibleApplicants.length ? (
            <EmployerPanel>
              <div
                data-testid="candidates-empty-triage-recovery"
                className="flex flex-wrap items-center justify-between gap-2 p-3.5 text-xs text-ink3"
              >
                <span>No loaded candidates match this quick triage filter.</span>
                <Button size="xs" variant="quiet" onClick={() => setTriageFilter('all')}>
                  Reset filter
                </Button>
              </div>
            </EmployerPanel>
          ) : null}
          {!loading && !error && visibleApplicants.length ? (
            <>
              {layout === 'board' && totalApplicants > applicants.length ? (
                <InlineAlert tone="warn">
                  Showing the first {applicants.length} of {totalApplicants} candidates. Switch to
                  the list layout to page through all of them.
                </InlineAlert>
              ) : null}
              {layout === 'board' ? (
                // Columns run to the bottom of the view, like a real board, not end under the first card.
                <div
                  className="grid auto-cols-[minmax(10.5rem,1fr)] grid-flow-col gap-2 overflow-x-auto overscroll-x-contain pb-2 lg:min-h-[calc(100dvh-15.5rem)]"
                  role="region"
                  aria-label="Candidate pipeline"
                  aria-busy={refreshing || undefined}
                  tabIndex={0}
                >
                  {APPLICANT_STAGES.map((stage) => (
                    <section
                      key={stage}
                      aria-label={`${STAGE_LABELS[stage]}, ${grouped[stage].length}`}
                      className={cn(
                        'min-h-40 rounded-[calc(var(--radius)+0.25rem)] border bg-[var(--jobs-muted-fill)] transition-colors',
                        draggedId && dragOverStage === stage
                          ? 'border-accent'
                          : 'border-[var(--jobs-hairline)]',
                      )}
                      onDragOver={(event) => {
                        event.preventDefault();
                        if (draggedId && dragOverStage !== stage) setDragOverStage(stage);
                      }}
                      onDragLeave={() => setDragOverStage((s) => (s === stage ? '' : s))}
                      onDrop={(event) => {
                        event.preventDefault();
                        const dragged = applicants.find((item) => applicantId(item) === draggedId);
                        if (dragged) void moveApplicant(dragged, stage);
                        setDraggedId('');
                        setDragOverStage('');
                      }}
                    >
                      <header className="sticky top-0 z-[1] flex items-center gap-2 rounded-t-[inherit] bg-[var(--jobs-muted-fill)] px-2.5 py-2">
                        <StageDot stage={stage} />
                        <h3 className="flex-1 truncate text-xs font-semibold text-ink">
                          {STAGE_LABELS[stage]}
                        </h3>
                        <span className="text-[length:var(--fs-xs)] tabular-nums text-ink3">
                          {grouped[stage].length}
                        </span>
                      </header>
                      {/* minmax(0,1fr): a long name or role truncates inside the column instead of widening the card past it. */}
                      <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5 px-1.5 pb-1.5">
                        {grouped[stage].map((applicant) => {
                          const id = applicantId(applicant);
                          const terminal = isTerminalStage(applicant.stage);
                          return (
                            <li
                              key={id}
                              data-candidate-id={id}
                              draggable={!terminal}
                              onDragStart={() => {
                                if (!terminal) setDraggedId(id);
                              }}
                              onDragEnd={() => {
                                setDraggedId('');
                                setDragOverStage('');
                              }}
                              className={cn(
                                'min-w-0 rounded-lg border bg-panel p-2 transition-colors',
                                selected.has(id) || focusedCandidateId === id
                                  ? 'border-accent'
                                  : 'border-[var(--jobs-hairline)] hover:border-[color-mix(in_srgb,var(--text)_22%,var(--border))]',
                                focusedCandidateId === id && 'ring-2 ring-accent/30',
                                !terminal && 'cursor-grab active:cursor-grabbing',
                              )}
                            >
                              <div className="flex items-start gap-2">
                                <input
                                  type="checkbox"
                                  className="mt-2"
                                  aria-label={`Select ${applicant.candidateName}`}
                                  checked={selected.has(id)}
                                  onChange={(event) =>
                                    toggleSelected(applicant, event.target.checked)
                                  }
                                />
                                <button
                                  type="button"
                                  className="flex min-w-0 flex-1 items-center gap-2 rounded-theme text-left outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                  onClick={() => setDetailId(id)}
                                >
                                  <Monogram name={applicant.candidateName} />
                                  <span className="min-w-0">
                                    <span className="block truncate text-[13px] font-semibold leading-tight text-ink">
                                      {applicant.candidateName}
                                    </span>
                                    <span className="block truncate text-[length:var(--fs-xs)] text-ink3">
                                      {applicant.jobTitle}
                                    </span>
                                  </span>
                                </button>
                              </div>
                              <div className="mt-2 flex items-center justify-between gap-2 border-t border-[var(--jobs-hairline)] pt-1.5">
                                <span className="shrink-0 whitespace-nowrap text-[length:var(--fs-xs)] text-ink3">
                                  {formatEmployerDate(applicant.submittedAt)}
                                </span>
                                {stageSelect(
                                  applicant,
                                  'h-6 min-w-0 max-w-32 rounded-md bg-[var(--jobs-muted-fill)] pr-1.5 text-[11px] font-medium text-ink2 outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-80',
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  ))}
                </div>
              ) : (
                <EmployerPanel>
                  <ul className="divide-y divide-edge" aria-label="Candidates">
                    {visibleApplicants.map((applicant) => {
                      const id = applicantId(applicant);
                      const isFocused = focusedCandidateId === id;
                      return (
                        <li
                          key={id}
                          data-candidate-id={id}
                          data-focused={isFocused ? 'true' : undefined}
                          data-selected={isFocused || undefined}
                          className="jobs-row grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-3.5 py-2 sm:grid-cols-[auto_minmax(12rem,1fr)_minmax(8rem,0.5fr)_minmax(9rem,0.45fr)]"
                        >
                          <input
                            type="checkbox"
                            aria-label={`Select ${applicant.candidateName}`}
                            checked={selected.has(id)}
                            onChange={(event) => toggleSelected(applicant, event.target.checked)}
                          />
                          <button
                            type="button"
                            className="flex min-w-0 items-center gap-2.5 rounded-theme text-left outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            onClick={() => setDetailId(id)}
                          >
                            <Monogram name={applicant.candidateName} />
                            <span className="min-w-0">
                              <span className="block truncate text-[13px] font-semibold leading-tight text-ink">
                                {applicant.candidateName}
                              </span>
                              <span className="block truncate text-[length:var(--fs-xs)] text-ink3">
                                {applicant.jobTitle} · {formatEmployerDate(applicant.submittedAt)}
                              </span>
                            </span>
                          </button>
                          <span className="col-start-2 truncate text-xs text-ink3 sm:col-start-auto">
                            {applicant.assigneeName || 'Unassigned'}
                          </span>
                          <div className="col-start-2 sm:col-start-auto">
                            {stageSelect(applicant, compactInputClass)}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  {totalApplicants > CANDIDATE_PAGE_SIZE ? (
                    <Pager
                      className="border-t border-edge p-2"
                      page={page}
                      pageCount={Math.ceil(totalApplicants / CANDIDATE_PAGE_SIZE)}
                      onPageChange={setPage}
                      label="Candidate pages"
                    />
                  ) : null}
                </EmployerPanel>
              )}
            </>
          ) : null}

          {showCompare ? (
            <CandidateCompareDialog
              applicants={selectedApplicants}
              onClose={() => setShowCompare(false)}
              onOpen={(id) => {
                setShowCompare(false);
                setDetailId(id);
              }}
            />
          ) : null}

          {detailId ? (
            <CandidateDetailDrawer
              key={detailId}
              organization={organization}
              applicantKey={detailId}
              members={members}
              refreshVersion={refreshVersion}
              onClose={() => setDetailId('')}
              onApplicantChange={replaceApplicant}
              onMove={moveApplicant}
              onAssign={assignApplicant}
              onOpenConversation={onOpenConversation}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/**
 * Saved filter sets behind one "Views" pill: pick one, delete one, or name the
 * current filters, instead of a select, a save button and a delete icon in the bar.
 */
function SavedViewsMenu({
  views,
  activeViewId,
  canSave,
  onApply,
  onSave,
  onDelete,
}: {
  views: CandidateSavedView[];
  activeViewId: string;
  canSave: boolean;
  onApply: (viewId: string) => void;
  onSave: (name: string) => void;
  onDelete: (viewId: string) => void;
}) {
  const [name, setName] = useState('');
  const active = views.find((view) => view.id === activeViewId);
  return (
    <FilterDropdown
      label="Views"
      value={active?.name ?? null}
      active={Boolean(active)}
      icon={Bookmark}
      align="end"
      width={280}
      panelAriaLabel="Saved views"
    >
      {(close) => (
        <div className="grid gap-1 p-1.5">
          {views.length ? (
            <ul aria-label="Saved views" className="grid gap-px">
              {views.map((view) => (
                <li key={view.id} className="flex items-center gap-1">
                  <button
                    type="button"
                    data-option
                    aria-current={view.id === activeViewId ? 'true' : undefined}
                    onClick={() => {
                      onApply(view.id);
                      close();
                    }}
                    className={cn(
                      'min-h-8 min-w-0 flex-1 truncate rounded-md px-2 text-left text-[length:var(--fs-xs)] font-medium text-ink2 hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent',
                      view.id === activeViewId && 'bg-[var(--jobs-muted-fill)] text-ink',
                    )}
                  >
                    {view.name}
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete saved view ${view.name}`}
                    onClick={() => onDelete(view.id)}
                    className="grid size-7 shrink-0 place-items-center rounded-md text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-bad focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <Trash2 className="size-3.5" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-2 py-1.5 text-[length:var(--fs-xs)] text-ink3">
              No saved views yet. Filter the pipeline, then save it here.
            </p>
          )}
          <form
            className="flex items-center gap-1 border-t border-[var(--jobs-hairline)] pt-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              if (!name.trim() || !canSave) return;
              onSave(name);
              setName('');
              close();
            }}
          >
            <label className="min-w-0 flex-1">
              <span className="sr-only">Saved view name</span>
              <input
                className={compactInputClass}
                value={name}
                disabled={!canSave}
                onChange={(event) => setName(event.target.value)}
                placeholder={canSave ? 'Name these filters' : 'Set a filter first'}
              />
            </label>
            <Button type="submit" size="xs" variant="primary" disabled={!canSave || !name.trim()}>
              <BookmarkPlus className="size-3.5" aria-hidden />
              Save
            </Button>
          </form>
        </div>
      )}
    </FilterDropdown>
  );
}
