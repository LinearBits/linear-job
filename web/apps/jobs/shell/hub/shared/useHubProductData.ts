import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  const resumesRequestRef = useRef(0);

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

  useEffect(() => {
    if (!needsApps && !needsResumes) return;
    if (signedIn) {
      let alive = true;
      if (needsApps) {
        const applicationsRequestId = ++applicationsRequestRef.current;
        setApplicationsLoading(true);
        setApplicationsLoadingMore(false);
        setApplicationsError(null);
        void loadApplicationsPage()
          .then((result) => {
            if (!alive || applicationsRequestId !== applicationsRequestRef.current) return;
            if (!result.ok) {
              setApplications([]);
              setApplicationsTotal(0);
              setApplicationCounts(undefined);
              setApplicationsError(result.error);
              setTracker((current) => ({ complete: true, version: current.version + 1 }));
              return;
            }
            setApplications(result.page.applications);
            setApplicationsTotal(result.page.total);
            setApplicationCounts(result.page.counts);
            setTracker((current) => ({
              complete: result.page.applications.length >= result.page.total,
              version: current.version + 1,
            }));
          })
          .catch((error: unknown) => {
            if (!alive || applicationsRequestId !== applicationsRequestRef.current) return;
            setApplicationsError(
              error instanceof Error ? error.message : 'Could not load applications.',
            );
          })
          .finally(() => {
            if (alive && applicationsRequestId === applicationsRequestRef.current) {
              setApplicationsLoading(false);
            }
          });
      } else {
        setApplicationsLoading(false);
        setApplicationsError(null);
      }
      if (needsResumes) {
        const resumesRequestId = ++resumesRequestRef.current;
        // Keep the loaded list through a refresh: consumers already gate on
        // loadedResumeOwnerKey, and clearing it would drop the match sort and
        // re-list the board twice.
        setResumesError(null);
        void listResumesResult()
          .then((result) => {
            if (!alive || resumesRequestId !== resumesRequestRef.current) return;
            setLoadedResumeOwnerKey(resumeOwnerKey);
            if (!result.ok) {
              setResumes([]);
              setResumesError(result.error);
              return;
            }
            setResumes(result.data);
          })
          .catch((error: unknown) => {
            if (!alive || resumesRequestId !== resumesRequestRef.current) return;
            setLoadedResumeOwnerKey(resumeOwnerKey);
            setResumes([]);
            setResumesError(error instanceof Error ? error.message : 'Could not load résumés.');
          })
          .finally(() => {
            if (alive && resumesRequestId === resumesRequestRef.current) {
              setResumesLoaded(true);
            }
          });
      }
      return () => {
        alive = false;
        applicationsRequestRef.current += 1;
        resumesRequestRef.current += 1;
      };
    }
    ++applicationsRequestRef.current;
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
    return undefined;
  }, [signedIn, userId, needsApps, needsResumes, resumeOwnerKey, productDataRefreshVersion]);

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
  const [fallback, setFallback] = useState<{ resumeId: string | null; scores: MatchMap }>({
    resumeId: null,
    scores: {},
  });
  const [matchPending, setMatchPending] = useState(false);
  const [matchError, setMatchError] = useState<string | null>(null);
  const matchedIdsRef = useRef<{ resumeId: string | null; ids: Set<string> }>({
    resumeId: null,
    ids: new Set(),
  });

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
  useEffect(() => {
    if (matchedIdsRef.current.resumeId !== matchedResumeId) {
      matchedIdsRef.current = { resumeId: matchedResumeId, ids: new Set() };
      setFallback({ resumeId: matchedResumeId, scores: {} });
    }
    setMatchError(null);
    const pendingIds = unscored
      ? unscored.split(',').filter((id) => !matchedIdsRef.current.ids.has(id))
      : [];
    if (!needsMatch || !matchedResumeId || pendingIds.length === 0) {
      setMatchPending(false);
      return;
    }
    let alive = true;
    setMatchPending(true);
    void matchJobs(matchedResumeId, pendingIds)
      .then((nextMatches) => {
        if (!alive) return;
        if (!nextMatches) {
          setMatchError('Résumé matching is temporarily unavailable.');
          return;
        }
        for (const id of pendingIds) matchedIdsRef.current.ids.add(id);
        setFallback((prev) => ({
          resumeId: matchedResumeId,
          scores: { ...prev.scores, ...nextMatches },
        }));
      })
      .catch((error: unknown) => {
        if (!alive) return;
        setMatchError(error instanceof Error ? error.message : 'Could not match this résumé.');
      })
      .finally(() => {
        if (alive) setMatchPending(false);
      });
    return () => {
      alive = false;
    };
  }, [needsMatch, matchedResumeId, unscored]);

  return { matches, matchPending, matchError };
}
