import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { triggerDownload } from '@jobs/shell/hub/resume-lab/applicantKitExport';
import { track } from '@/lib/analytics/track';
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
import { compactError } from './employerUi';
import { buildCandidatesCsv } from './employerIntelligence';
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

export function useEmployerCandidatesData({
  organization,
  verified,
  refreshVersion,
  layout,
  page,
  jobId,
  stageFilter,
  assigneeId,
  search,
  triageFilter,
}: {
  organization: EmployerOrganization;
  verified: boolean;
  refreshVersion: number;
  layout: 'board' | 'list';
  page: number;
  jobId: string;
  stageFilter: ApplicantStage | '';
  assigneeId: string;
  search: string;
  triageFilter: TriageFilter;
}) {
  const { queryClient } = useAppRuntime();
  const [applicants, setApplicants] = useState<ApplicantSummary[]>([]);
  const [totalApplicants, setTotalApplicants] = useState(0);
  const [jobs, setJobs] = useState<EmployerJob[]>([]);
  const [members, setMembers] = useState<EmployerMembership[]>([]);
  const [jobsLoadError, setJobsLoadError] = useState('');
  const [membersLoadError, setMembersLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  // The filters, page and layout the rows on screen answer; empty until a first load.
  const [shownView, setShownView] = useState('');
  // Selection survives paging, so it keeps each picked row, not just its id:
  // Export and Compare need rows that are no longer on screen.
  const [selected, setSelected] = useState<ReadonlyMap<string, ApplicantSummary>>(() => new Map());
  const [moveAnnouncement, setMoveAnnouncement] = useState('');
  const [mutating, setMutating] = useState('');
  const [actionError, setActionError] = useState('');

  const hasLoadedRef = useRef(false);
  // Ids already subtracted from totalApplicants (filtered out of view) so a
  // repeat replaceApplicant for the same id (optimistic move + server echo, and
  // StrictMode's double-invoked updaters) can't double-decrement the total.
  const countedOutRef = useRef(new Set<string>());
  const referenceRequestRef = useRef(0);
  const movingIdsRef = useRef(new Set<string>());
  const assigningIdsRef = useRef(new Set<string>());
  // Guards the query-to-local sync effect so an in-flight refetch started before
  // a newer optimistic/saved write cannot overwrite the newer local row.
  const writeVersionRef = useRef(0);
  const completedFetchWriteVersionRef = useRef(0);
  const applicantsQueryKey = useMemo(
    () => ['jobs', 'employerApplicants', organization.id] as const,
    [organization.id],
  );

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

  const view = JSON.stringify([layout, page, filters]);
  const applicantsQuery = useQuery(
    {
      queryKey: [
        'jobs',
        'employerApplicants',
        organization.id,
        verified,
        layout,
        page,
        filters,
        refreshVersion,
      ],
      enabled: verified,
      staleTime: 0,
      queryFn: async ({ signal }) => {
        const startedAtWriteVersion = writeVersionRef.current;
        const result = await listEmployerApplicants(
          organization.id,
          layout === 'board'
            ? { ...filters, limit: CANDIDATE_BOARD_LIMIT, offset: 0, signal }
            : {
                ...filters,
                limit: CANDIDATE_PAGE_SIZE,
                offset: page * CANDIDATE_PAGE_SIZE,
                signal,
              },
        );
        completedFetchWriteVersionRef.current = startedAtWriteVersion;
        return result;
      },
    },
    queryClient,
  );
  const refetchApplicants = applicantsQuery.refetch;

  const loadApplicants = useCallback(async () => {
    if (!verified) {
      setApplicants([]);
      setTotalApplicants(0);
      setLoading(false);
      setRefreshing(false);
      return;
    }
    await refetchApplicants();
  }, [refetchApplicants, verified]);

  useEffect(() => {
    void loadReferenceData();
  }, [loadReferenceData, refreshVersion]);

  useEffect(() => {
    if (!verified) {
      countedOutRef.current = new Set();
      setApplicants([]);
      setTotalApplicants(0);
      setShownView('');
      setError('');
      setLoading(false);
      setRefreshing(false);
      return;
    }
    if (applicantsQuery.isFetching) {
      setError('');
      if (hasLoadedRef.current) setRefreshing(true);
      else setLoading(true);
      return;
    }
    if (applicantsQuery.isError) {
      setError(compactError(applicantsQuery.error));
      setLoading(false);
      setRefreshing(false);
      return;
    }
    if (applicantsQuery.data) {
      if (shownView === view && completedFetchWriteVersionRef.current < writeVersionRef.current) {
        setRefreshing(false);
        setLoading(false);
        return;
      }
      countedOutRef.current = new Set();
      setApplicants(applicantsQuery.data.items);
      setTotalApplicants(applicantsQuery.data.total);
      setShownView(view);
      hasLoadedRef.current = true;
      setError('');
      setLoading(false);
      setRefreshing(false);
    }
  }, [
    applicantsQuery.data,
    applicantsQuery.dataUpdatedAt,
    applicantsQuery.error,
    applicantsQuery.errorUpdatedAt,
    applicantsQuery.isError,
    applicantsQuery.isFetching,
    verified,
    view,
  ]);

  // Clear selections when the filter set actually changes — but not on mere
  // pagination or a board/list layout switch, which must preserve picks.
  useEffect(() => {
    setSelected(new Map());
  }, [filters, organization.id]);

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
      movingIdsRef.current.add(id);
      if (isTerminalStage(stage) && !(await confirmFinalStage(stage, current.candidateName))) {
        movingIdsRef.current.delete(id);
        return null;
      }
      setMutating(`stage:${id}`);
      setActionError('');
      writeVersionRef.current += 1;
      void queryClient.cancelQueries({ queryKey: applicantsQueryKey });
      // Move the card at once; put it back if the server refuses.
      replaceApplicant({ ...current, stage });
      try {
        const saved = await updateEmployerApplicantStage(organization.id, id, stage);
        writeVersionRef.current += 1;
        replaceApplicant(saved);
        trackStageChange(current.stage, stage);
        setMoveAnnouncement(`Moved ${current.candidateName} to ${STAGE_LABELS[stage]}.`);
        return saved;
      } catch (nextError) {
        writeVersionRef.current += 1;
        replaceApplicant(current);
        setActionError(compactError(nextError));
        return null;
      } finally {
        movingIdsRef.current.delete(id);
        setMutating((value) => (value === `stage:${id}` ? '' : value));
        void queryClient.invalidateQueries({ queryKey: applicantsQueryKey });
      }
    },
    [applicantsQueryKey, organization.id, queryClient, replaceApplicant],
  );

  const assignApplicant = useCallback(
    async (current: ApplicantSummary, profileId: string): Promise<ApplicantSummary | null> => {
      const id = applicantId(current);
      if (assigningIdsRef.current.has(id)) return null;
      assigningIdsRef.current.add(id);
      setMutating(`assign:${id}`);
      setActionError('');
      writeVersionRef.current += 1;
      void queryClient.cancelQueries({ queryKey: applicantsQueryKey });
      try {
        const saved = await assignEmployerApplicant(organization.id, id, profileId || null);
        writeVersionRef.current += 1;
        replaceApplicant(saved);
        return saved;
      } catch (nextError) {
        setActionError(compactError(nextError));
        return null;
      } finally {
        assigningIdsRef.current.delete(id);
        setMutating((value) => (value === `assign:${id}` ? '' : value));
        void queryClient.invalidateQueries({ queryKey: applicantsQueryKey });
      }
    },
    [applicantsQueryKey, organization.id, queryClient, replaceApplicant],
  );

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
      isTerminalStage(stage) &&
      !(await confirmFinalStage(
        stage,
        `${ids.length} selected applicant${ids.length === 1 ? '' : 's'}`,
      ))
    ) {
      return;
    }
    setMutating('bulk');
    setActionError('');
    writeVersionRef.current += 1;
    void queryClient.cancelQueries({ queryKey: applicantsQueryKey });
    const before = new Map(
      selectedApplicants.map((applicant) => [applicantId(applicant), applicant.stage]),
    );
    // allSettled: one refused move (a final-stage candidate on a page not loaded
    // here) must not abort the batch. Apply the rest and report the count.
    const results = await Promise.allSettled(
      ids.map((id) => updateEmployerApplicantStage(organization.id, id, stage)),
    );
    writeVersionRef.current += 1;
    for (const result of results) {
      if (result.status !== 'fulfilled') continue;
      replaceApplicant(result.value);
      const from = before.get(applicantId(result.value));
      if (from) trackStageChange(from, stage);
    }
    const failed = results.filter((result) => result.status === 'rejected').length;
    setMutating((value) => (value === 'bulk' ? '' : value));
    void queryClient.invalidateQueries({ queryKey: applicantsQueryKey });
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
    writeVersionRef.current += 1;
    void queryClient.cancelQueries({ queryKey: applicantsQueryKey });
    try {
      const updated = await Promise.all(
        ids.map((id) => assignEmployerApplicant(organization.id, id, profileId || null)),
      );
      writeVersionRef.current += 1;
      updated.forEach(replaceApplicant);
      setSelected(new Map());
    } catch (nextError) {
      writeVersionRef.current += 1;
      setActionError(
        `${compactError(nextError)} Some owners may have changed; the list was refreshed.`,
      );
      await loadApplicants();
    } finally {
      void queryClient.invalidateQueries({ queryKey: applicantsQueryKey });
      setMutating((value) => (value === 'bulk-assign' ? '' : value));
    }
  }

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

  function clearSelected() {
    setSelected(new Map());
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
      setMutating((value) => (value === 'export-all' ? '' : value));
    }
  }

  return {
    applicants,
    totalApplicants,
    jobs,
    members,
    assignable,
    jobsLoadError,
    membersLoadError,
    loading,
    refreshing,
    error: shownView === view ? '' : error,
    refreshError: shownView === view ? error : '',
    selected,
    selectedApplicants,
    visibleApplicants,
    grouped,
    mutating,
    actionError,
    moveAnnouncement,
    loadReferenceData,
    loadApplicants,
    replaceApplicant,
    moveApplicant,
    assignApplicant,
    bulkMove,
    bulkAssign,
    toggleSelected,
    selectShown,
    clearSelected,
    downloadCsv,
    exportAll,
  };
}
