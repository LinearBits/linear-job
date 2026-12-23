import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useGuestMigrationRefresh } from '@jobs/hooks/useGuestMigrationRefresh';
import { platformFetchResult } from '@jobs/platform/api/platformClient';
import { APPLICATION_ROWS } from '@jobs/shell/jobs/data/applicationReads';
import { listResumesResult, type ResumeSummary } from '@jobs/shell/resumes/data/resumesApi';
import {
  listApplicationsForJobs,
  matchJobs,
  type Application,
  type ApplicationCounts,
  type ApplicationsPage,
  type JobSummary,
  type MatchMap,
} from '@jobs/shell/jobs/data/jobsApi';
import { useHubActiveResume } from '../resume-lab/hubActiveResumeStore';
import { listGuestApplicationsAsApi, listGuestResumeSummaries } from '@jobs/store/guestPersistence';

/**
 * Applications read that keeps the failure. `listApplications` collapses a 500 or
 * a dropped connection into an empty page, so the hub would show a signed-in user
 * an empty pipeline instead of the workspace-data error banner.
 */
async function loadApplicationsPage(opts?: {
  limit?: number;
  offset?: number;
}): Promise<{ ok: true; page: ApplicationsPage } | { ok: false; error: string }> {
  const limit = opts?.limit ?? 100;
  const offset = opts?.offset ?? 0;
  const qs = new URLSearchParams({
    ...APPLICATION_ROWS,
    limit: String(limit),
    offset: String(offset),
  });
  const result = await platformFetchResult<ApplicationsPage>(`/api/jobs/applications?${qs}`);
  if (!result.ok) return { ok: false, error: result.error };
  return {
    ok: true,
    page: {
      applications: result.data?.applications ?? [],
      total: result.data?.total ?? 0,
      limit: result.data?.limit ?? limit,
      offset: result.data?.offset ?? offset,
      counts: result.data?.counts,
    },
  };
}

export function useHubProductData({
  signedIn,
  userId,
  resumeOwnerKey,
  needsApps,
  needsResumes,
}: {
  signedIn: boolean;
  userId: string | null | undefined;
  resumeOwnerKey: string;
  needsApps: boolean;
  needsResumes: boolean;
}) {
  const { queryClient } = useAppRuntime();
  const [applications, setApplications] = useState<Application[]>([]);
  const [applicationsTotal, setApplicationsTotal] = useState(0);
  const [applicationCounts, setApplicationCounts] = useState<ApplicationCounts | undefined>();
  const [applicationsLoading, setApplicationsLoading] = useState(true);
  const [applicationsLoadingMore, setApplicationsLoadingMore] = useState(false);
  const [applicationsError, setApplicationsError] = useState<string | null>(null);
  const [resumes, setResumes] = useState<ResumeSummary[]>([]);
  const [resumesLoaded, setResumesLoaded] = useState(false);
  const [resumesError, setResumesError] = useState<string | null>(null);
  const [loadedResumeOwnerKey, setLoadedResumeOwnerKey] = useState<string | null>(null);
  const [productDataRefreshVersion, setProductDataRefreshVersion] = useState(0);
  // The first page holds the newest 100 rows; `complete` is false when the
  // account has more, and `version` counts reloads of that page.
  const [tracker, setTracker] = useState({ complete: true, version: 0 });

  const activeResumeId = useHubActiveResume();
  const applicationsRequestRef = useRef(0);
  const appliedPageRef = useRef<{ data: unknown; at: number } | null>(null);

  // The stored default résumé while it is still in the list, else the newest
  // one. Read-only: only the library's "Make default" stores a choice, so
  // opening Search never moves the user's default.
  const resolvedResumeId =
    resumesLoaded && loadedResumeOwnerKey === resumeOwnerKey
      ? activeResumeId && resumes.some((resume) => resume.id === activeResumeId)
        ? activeResumeId
        : (resumes[0]?.id ?? null)
      : null;
  const matchedResumeId = signedIn ? resolvedResumeId : null;

  const applicationsQuery = useQuery(
    {
      queryKey: ['jobs', 'hub', 'applications', userId, productDataRefreshVersion],
      enabled: signedIn && needsApps,
      queryFn: () => loadApplicationsPage(),
      staleTime: 0,
      gcTime: 0,
      retry: false,
    },
    queryClient,
  );
  const resumesQuery = useQuery(
    {
      queryKey: ['jobs', 'hub', 'resumes', userId, resumeOwnerKey, productDataRefreshVersion],
      enabled: signedIn && needsResumes,
      queryFn: () => listResumesResult(),
      staleTime: 0,
      gcTime: 0,
      retry: false,
    },
    queryClient,
  );

  useEffect(() => {
    if (!needsApps && !needsResumes) return;
    if (signedIn) {
      if (!needsApps) {
        setApplicationsLoading(false);
        setApplicationsError(null);
      } else if (applicationsQuery.isFetching) {
        applicationsRequestRef.current += 1;
        setApplicationsLoading(true);
        setApplicationsLoadingMore(false);
        setApplicationsError(null);
      } else if (applicationsQuery.isError) {
        setApplicationsError(
          applicationsQuery.error instanceof Error
            ? applicationsQuery.error.message
            : 'Could not load applications.',
        );
        setApplicationsLoading(false);
      } else if (applicationsQuery.data) {
        const result = applicationsQuery.data;
        setApplicationsLoading(false);
        // Each read replaces the rows once; roles saved here since then stay.
        const applied = appliedPageRef.current;
        if (applied?.data === result && applied.at === applicationsQuery.dataUpdatedAt) return;
        appliedPageRef.current = { data: result, at: applicationsQuery.dataUpdatedAt };
        if (!result.ok) {
          setApplications([]);
          setApplicationsTotal(0);
          setApplicationCounts(undefined);
          setApplicationsError(result.error);
          setTracker((current) => ({ complete: true, version: current.version + 1 }));
        } else {
          setApplications(result.page.applications);
          setApplicationsTotal(result.page.total);
          setApplicationCounts(result.page.counts);
          setTracker((current) => ({
            complete: result.page.applications.length >= result.page.total,
            version: current.version + 1,
          }));
        }
      }
      return;
    }
    ++applicationsRequestRef.current;
    appliedPageRef.current = null;
    setApplicationsLoadingMore(false);
    if (needsApps) {
      const guestApps = listGuestApplicationsAsApi();
      setApplications(guestApps);
      setApplicationsTotal(guestApps.length);
      setApplicationCounts(undefined);
      setApplicationsLoading(false);
      setApplicationsError(null);
      setTracker((current) => ({ complete: true, version: current.version + 1 }));
    } else {
      setApplications([]);
      setApplicationsTotal(0);
      setApplicationCounts(undefined);
      setApplicationsLoading(false);
      setApplicationsError(null);
    }
  }, [
    signedIn,
    userId,
    needsApps,
    needsResumes,
    productDataRefreshVersion,
    applicationsQuery.data,
    applicationsQuery.dataUpdatedAt,
    applicationsQuery.error,
    applicationsQuery.isError,
    applicationsQuery.isFetching,
  ]);

  useEffect(() => {
    if (!needsApps && !needsResumes) return;
    if (signedIn) {
      if (!needsResumes) return;
      if (resumesQuery.isFetching) {
        setResumesError(null);
      } else if (resumesQuery.isError) {
        setLoadedResumeOwnerKey(resumeOwnerKey);
        setResumes([]);
        setResumesError(
          resumesQuery.error instanceof Error
            ? resumesQuery.error.message
            : 'Could not load résumés.',
        );
        setResumesLoaded(true);
      } else if (resumesQuery.data) {
        const result = resumesQuery.data;
        setLoadedResumeOwnerKey(resumeOwnerKey);
        if (!result.ok) {
          setResumes([]);
          setResumesError(result.error);
        } else {
          setResumes(result.data);
        }
        setResumesLoaded(true);
      }
      return;
    }
    if (needsResumes) {
      setResumes(listGuestResumeSummaries());
      setLoadedResumeOwnerKey(resumeOwnerKey);
      setResumesLoaded(true);
      setResumesError(null);
    } else {
      setResumes([]);
      setLoadedResumeOwnerKey(null);
      setResumesLoaded(false);
      setResumesError(null);
    }
  }, [
    signedIn,
    userId,
    needsApps,
    needsResumes,
    resumeOwnerKey,
    productDataRefreshVersion,
    resumesQuery.data,
    resumesQuery.dataUpdatedAt,
    resumesQuery.error,
    resumesQuery.isError,
    resumesQuery.isFetching,
  ]);

  const refreshProductData = useCallback(() => {
    if (signedIn) {
      setProductDataRefreshVersion((version) => version + 1);
      return;
    }
    const guestApps = listGuestApplicationsAsApi();
    setApplications(guestApps);
    setApplicationsTotal(guestApps.length);
    setApplicationCounts(undefined);
    setTracker((current) => ({ complete: true, version: current.version + 1 }));
    setResumes(listGuestResumeSummaries());
    setLoadedResumeOwnerKey(resumeOwnerKey);
    setResumesLoaded(true);
    setApplicationsLoading(false);
    setApplicationsError(null);
    setResumesError(null);
  }, [signedIn, resumeOwnerKey]);

  const handleLoadMoreApplications = useCallback(async () => {
    if (!signedIn || applicationsLoadingMore || applications.length >= applicationsTotal) return;
    const requestId = ++applicationsRequestRef.current;
    setApplicationsLoadingMore(true);
    setApplicationsError(null);
    try {
      const result = await loadApplicationsPage({ offset: applications.length, limit: 100 });
      if (requestId !== applicationsRequestRef.current) return;
      if (!result.ok) {
        setApplicationsError(result.error);
        return;
      }
      setApplications((current) => {
        const known = new Set(current.map((application) => application.id));
        return [
          ...current,
          ...result.page.applications.filter((application) => !known.has(application.id)),
        ];
      });
      setApplicationsTotal(result.page.total);
      setApplicationCounts(result.page.counts);
    } catch (error) {
      if (requestId !== applicationsRequestRef.current) return;
      setApplicationsError(
        error instanceof Error ? error.message : 'Could not load more applications.',
      );
    } finally {
      if (requestId === applicationsRequestRef.current) {
        setApplicationsLoadingMore(false);
      }
    }
  }, [signedIn, applicationsLoadingMore, applications.length, applicationsTotal]);

  useGuestMigrationRefresh(refreshProductData);

  const applicationsByJob = useMemo(() => {
    const map = new Map<string, Application>();
    for (const app of applications) map.set(app.jobId, app);
    return map;
  }, [applications]);

  // A pending email apply answers without a row: nothing to upsert.
  const upsertApplication = useCallback((app: Application | null | undefined) => {
    if (!app?.id) return;
    setApplications((prev) => [app, ...prev.filter((a) => a.id !== app.id)]);
  }, []);

  /** Older rows found by job id join the end of the list; rows already held win. */
  const mergeApplications = useCallback((found: Application[]) => {
    setApplications((prev) => {
      const known = new Set(prev.map((a) => a.id));
      const additions = found.filter((a) => !known.has(a.id));
      return additions.length > 0 ? [...prev, ...additions] : prev;
    });
  }, []);

  const shiftApplicationCounts = useCallback(
    (before: Application | undefined, after: Application | undefined) => {
      if (!before && !after) return;
      const recentApply = (at: string | null | undefined) =>
        !!at && Date.now() - new Date(at).getTime() < 7 * 24 * 60 * 60 * 1000;
      setApplicationCounts((counts) => {
        if (!counts) return counts;
        const next = { ...counts };
        if (before) next[before.status] = Math.max(0, (next[before.status] ?? 0) - 1);
        if (after) next[after.status] = (next[after.status] ?? 0) + 1;
        if (!before) next.total += 1;
        if (!after) next.total = Math.max(0, next.total - 1);
        const had = recentApply(before?.appliedAt);
        const has = recentApply(after?.appliedAt);
        if (has && !had) next.appliedLast7 += 1;
        if (had && !has) next.appliedLast7 = Math.max(0, next.appliedLast7 - 1);
        return next;
      });
    },
    [],
  );

  const refreshGuestApplications = useCallback(() => {
    setApplications(listGuestApplicationsAsApi());
  }, []);

  return {
    applications,
    applicationsTotal,
    applicationCounts,
    applicationsLoading,
    applicationsLoadingMore,
    applicationsError,
    resumes,
    resumesLoaded,
    resumesError,
    loadedResumeOwnerKey,
    activeResumeId,
    resolvedResumeId,
    matchedResumeId,
    applicationsByJob,
    trackerComplete: tracker.complete,
    trackerVersion: tracker.version,
    upsertApplication,
    mergeApplications,
    shiftApplicationCounts,
    refreshProductData,
    handleLoadMoreApplications,
    refreshGuestApplications,
    setApplications,
    setResumes,
    setLoadedResumeOwnerKey,
    setResumesLoaded,
  };
}

/**
 * The hub reads only the newest page of the tracker. When the account holds
 * more, visible postings missing from that page are looked up by job id, so an
 * older saved or applied role never shows as untracked (or offers "Save").
 */
export function useApplicationsForVisibleJobs({
  signedIn,
  jobs,
  applicationsByJob,
  trackerComplete,
  trackerVersion,
  mergeApplications,
}: {
  signedIn: boolean;
  jobs: readonly Pick<JobSummary, 'id'>[];
  applicationsByJob: Map<string, Application>;
  trackerComplete: boolean;
  trackerVersion: number;
  mergeApplications: (found: Application[]) => void;
}) {
  // Job ids already asked about for this load of the tracker page. A reload
  // drops the rows merged in, so it asks again.
  const checkedRef = useRef({ version: trackerVersion, ids: new Set<string>() });
  useEffect(() => {
    if (checkedRef.current.version !== trackerVersion) {
      checkedRef.current = { version: trackerVersion, ids: new Set() };
    }
    if (!signedIn || trackerComplete) return;
    const checked = checkedRef.current;
    const missing = jobs
      .map((job) => job.id)
      .filter((id) => !applicationsByJob.has(id) && !checked.ids.has(id));
    if (missing.length === 0) return;
    for (const id of missing) checked.ids.add(id);
    void listApplicationsForJobs(missing).then((found) => {
      if (checkedRef.current !== checked) return;
      if (!found) {
        // A failed read retries on the next change instead of being remembered.
        for (const id of missing) checked.ids.delete(id);
        return;
      }
      if (found.length > 0) mergeApplications(found);
    });
  }, [applicationsByJob, jobs, mergeApplications, signedIn, trackerComplete, trackerVersion]);
}

export function useHubJobMatches({
  jobs,
  matchedResumeId,
  needsMatch,
}: {
  jobs: JobSummary[];
  matchedResumeId: string | null;
  needsMatch: boolean;
}) {
  const { queryClient } = useAppRuntime();
  const [fallback, setFallback] = useState<{ resumeId: string | null; scores: MatchMap }>({
    resumeId: null,
    scores: {},
  });
  const [matchedTracker, setMatchedTracker] = useState<{
    resumeId: string | null;
    ids: ReadonlySet<string>;
  }>(() => ({ resumeId: matchedResumeId, ids: new Set() }));

  // Inline scores belong to the current listing. Derive them during render
  // so a refresh replaces the old score without caching every viewed page.
  const matches = useMemo(() => {
    const scores: MatchMap = {};
    if (!needsMatch || !matchedResumeId) return scores;
    for (const job of jobs) {
      if (job.matchScore != null) {
        scores[job.id] = {
          score: job.matchScore,
          matchedSkills: [],
          missingSkills: [],
          ...(job.matchVerdict ? { verdict: job.matchVerdict } : {}),
        };
      } else if (fallback.resumeId === matchedResumeId) {
        const saved = fallback.scores[job.id];
        if (saved) scores[job.id] = saved;
      }
    }
    return scores;
  }, [fallback, jobs, matchedResumeId, needsMatch]);

  const unscored = jobs
    .filter((job) => job.matchScore == null)
    .map((job) => job.id)
    .join(',');

  const pendingIds = useMemo(() => {
    if (!needsMatch || !matchedResumeId || !unscored) return [];
    const seen = matchedTracker.resumeId === matchedResumeId ? matchedTracker.ids : new Set();
    return unscored.split(',').filter((id) => !seen.has(id));
  }, [matchedResumeId, matchedTracker, needsMatch, unscored]);

  const pendingKey = pendingIds.join(',');
  const matchQuery = useQuery(
    {
      queryKey: ['jobs', 'hub', 'match-jobs', matchedResumeId, pendingKey],
      enabled: needsMatch && Boolean(matchedResumeId) && pendingKey.length > 0,
      queryFn: () => matchJobs(matchedResumeId!, pendingKey.split(',')),
      staleTime: 0,
      gcTime: 0,
      retry: false,
    },
    queryClient,
  );

  useEffect(() => {
    if (matchedTracker.resumeId !== matchedResumeId) {
      setMatchedTracker({ resumeId: matchedResumeId, ids: new Set() });
      setFallback({ resumeId: matchedResumeId, scores: {} });
    }
  }, [matchedResumeId, matchedTracker.resumeId]);

  useEffect(() => {
    if (!needsMatch || !matchedResumeId || !pendingKey || matchQuery.isFetching) return;
    if (!matchQuery.data) return;
    const requested = pendingKey.split(',');
    const nextMatches = matchQuery.data;
    setMatchedTracker((prev) => {
      const base = prev.resumeId === matchedResumeId ? prev.ids : new Set<string>();
      const next = new Set(base);
      for (const id of requested) next.add(id);
      return { resumeId: matchedResumeId, ids: next };
    });
    setFallback((prev) => ({
      resumeId: matchedResumeId,
      scores: {
        ...(prev.resumeId === matchedResumeId ? prev.scores : {}),
        ...nextMatches,
      },
    }));
  }, [matchQuery.data, matchQuery.isFetching, matchedResumeId, needsMatch, pendingKey]);

  const matchPending =
    needsMatch && Boolean(matchedResumeId) && pendingKey.length > 0 && matchQuery.isFetching;
  const matchError =
    needsMatch && Boolean(matchedResumeId) && pendingKey.length > 0 && !matchQuery.isFetching
      ? matchQuery.isError
        ? matchQuery.error instanceof Error
          ? matchQuery.error.message
          : 'Could not match this résumé.'
        : matchQuery.data === null
          ? 'Résumé matching is temporarily unavailable.'
          : null
      : null;

  return { matches, matchPending, matchError };
}
