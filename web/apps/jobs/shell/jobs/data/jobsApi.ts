import {
  ApiRequestError,
  platformFetch,
  platformFetchResult,
} from '@jobs/platform/api/platformClient';
import type {
  Application,
  ApplicationPatch,
  ApplicationPriority,
  ApplicationStatus,
  FetchJobReason,
  FetchJobResult,
  JobDetail,
  JobSearchQuery,
  JobMatch,
  JobMatchCount,
  JobSearchSuggestion,
  JobSearchSuggestions,
  JobScreeningQuestion,
  JobStats,
  JobsPage,
  JobSummary,
  JobsResult,
  MatchMap,
  ResumeJobMatchRow,
  ResumeMatchesPage,
} from '@jobs/lib/types/jobTypes';
import { isLocalId } from '@jobs/lib/persistence/localId';
import { localJobDetail, localJobsPage, LOCAL_JOB_STATS } from './jobsLocal';
import { notifyApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import {
  APPLICATION_ROWS,
  type ApplicationCounts,
  type ApplicationsPage,
} from './applicationReads';
import { buildJobSearchQuery } from './jobSearchQuery';
import { jobsRequest, type JobsRequestError } from './jobsRequest';

export { buildJobSearchQuery } from './jobSearchQuery';
export {
  createContact,
  createContactTouch,
  createSavedSearch,
  deleteContact,
  deleteSavedSearch,
  listContacts,
  listFollowUps,
  listSavedSearches,
  listSavedSearchSettings,
  listSavedSearchesStrict,
  matchJobs,
  previewSavedSearch,
  setApplicationContact,
  updateContact,
  updateSavedSearch,
} from './contactsAndSavedSearchesApi';
export type {
  ContactLeadStatus,
  ContactRelationship,
  ContactTouch,
  FollowUp,
  JobContact,
  SavedSearch,
  SavedSearchCadence,
  SavedSearchInput,
  SavedSearchPreview,
} from './contactsAndSavedSearchesApi';

export type {
  Application,
  ApplicationCounts,
  ApplicationsPage,
  ApplicationPatch,
  ApplicationPriority,
  ApplicationStatus,
  FetchJobReason,
  FetchJobResult,
  JobDetail,
  JobSearchQuery,
  JobMatch,
  JobMatchCount,
  JobSearchSuggestion,
  JobScreeningQuestion,
  JobStats,
  JobsPage,
  JobSummary,
  JobsResult,
  MatchMap,
  ResumeJobMatchRow,
  ResumeMatchesPage,
};

function demoJobsEnabled(): boolean {
  return import.meta.env.DEV && import.meta.env.VITE_JOBS_DEMO_DATA === '1';
}

const JOB_STATS_PATH = '/api/jobs/stats';

export async function listJobs(
  filter: JobSearchQuery = {},
  opts: { signal?: AbortSignal } = {},
): Promise<JobsPage> {
  // Credentialed even for plain browsing: the catalog answers only the module's
  // audience, and a cloud résumé scope needs the session cookie besides.
  const requestOptions = opts.signal ? { signal: opts.signal } : {};
  const outcome = await platformFetchResult<JobsPage>(
    `/api/jobs/jobs${buildJobSearchQuery(filter)}`,
    requestOptions,
  );
  opts.signal?.throwIfAborted();

  const demoEnabled = demoJobsEnabled();
  if (!outcome.ok && !demoEnabled) {
    throw new ApiRequestError(outcome.error, outcome.status);
  }
  const result = outcome.ok ? outcome.data : null;
  if (demoEnabled) {
    if (!result) return localJobsPage(filter);
    if (result.total === 0) {
      // Check the whole board before substituting sample results for an empty search.
      const stats = await platformFetch<JobStats>(JOB_STATS_PATH, requestOptions);
      opts.signal?.throwIfAborted();
      if (stats?.activeTotal === 0) return localJobsPage(filter);
    }
  }
  if (result) return result;
  return {
    jobs: [],
    total: 0,
    limit: filter.limit ?? 30,
    offset: filter.offset ?? 0,
    error: 'Couldn’t load jobs. Check your connection and try again.',
  };
}

/** Below this the server answers empty anyway, so the request is skipped. */
const MIN_SUGGEST_QUERY_LEN = 2;

/**
 * Typeahead rows for the hero search box. Returns an empty list on any failure
 * so a flaky suggest never blocks the free-text search the user can still run.
 */
export async function suggestJobSearch(
  query: string,
  opts: { limit?: number; signal?: AbortSignal } = {},
): Promise<JobSearchSuggestion[]> {
  const q = query.trim();
  if (q.length < MIN_SUGGEST_QUERY_LEN) return [];
  const params = new URLSearchParams({ q });
  if (opts.limit !== undefined) params.set('limit', String(opts.limit));
  const result = await platformFetch<JobSearchSuggestions>(`/api/jobs/suggest?${params}`, {
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  return result?.suggestions ?? [];
}

export function jobSummaryAsDetail(summary: JobSummary): JobDetail {
  return { ...summary, description: '', contentHash: '', events: [] };
}

export async function fetchJob(id: string): Promise<FetchJobResult> {
  if (demoJobsEnabled()) {
    const local = localJobDetail(id);
    if (local) return { ok: true, job: local };
  }
  // Demo / guest ids are never cloud UUIDs — skip the API (would 404/500).
  if (isLocalId(id)) return { ok: false, reason: 'not_found' };
  const res = await jobsRequest<JobDetail>(`/api/jobs/jobs/${encodeURIComponent(id)}`);
  if (res.ok) return { ok: true, job: res.data };
  if (res.status === 404) return { ok: false, reason: 'not_found' };
  if (res.status === 0) return { ok: false, reason: 'network' };
  return { ok: false, reason: 'server' };
}

export async function getJobStats(): Promise<JobStats | null> {
  const result = await platformFetch<JobStats>(JOB_STATS_PATH);
  if (!demoJobsEnabled() || (result && result.activeTotal > 0)) return result;
  return LOCAL_JOB_STATS;
}

/**
 * How many jobs on the whole board the résumé already scores at or above
 * `minScore` — it counts stored scores and never re-scores, so a résumé that has
 * never been matched counts 0. Null when the read failed or the résumé is not
 * the caller's, so callers can omit rather than render a zero as a finding.
 */
export async function getMatchCount(
  resumeId: string,
  minScore?: number,
): Promise<JobMatchCount | null> {
  if (isLocalId(resumeId)) return null;
  const params = new URLSearchParams({ resumeId });
  if (minScore !== undefined) params.set('minScore', String(minScore));
  return platformFetch<JobMatchCount>(`/api/jobs/match-count?${params}`);
}

/**
 * Catalog-ranked hybrid matches for the Matching Lab. Independent of the board
 * page; polls with `scoring: "pending"` until board scoring has persisted rows.
 */
export async function listResumeMatches(
  resumeId: string,
  opts?: { limit?: number; minScore?: number; country?: string },
): Promise<ResumeMatchesPage | null> {
  if (isLocalId(resumeId)) return null;
  const params = new URLSearchParams({ resumeId });
  if (opts?.limit !== undefined) {
    // The server 400s outside 1..50, and platformFetch collapses non-2xx to
    // null — an out-of-range limit would render as an empty panel. Clamp here.
    params.set('limit', String(Math.min(50, Math.max(1, Math.floor(opts.limit)))));
  }
  if (opts?.minScore !== undefined) params.set('minScore', String(opts.minScore));
  if (opts?.country) params.set('country', opts.country);
  return platformFetch<ResumeMatchesPage>(`/api/jobs/matches?${params}`);
}

export async function listApplications(opts?: {
  limit?: number;
  offset?: number;
  status?: ApplicationStatus;
  search?: string;
}): Promise<ApplicationsPage> {
  const { qs, limit, offset } = applicationsQuery(opts);
  const result = await platformFetch<ApplicationsPage>(`/api/jobs/applications?${qs}`);
  return normalizeApplicationsPage(result, limit, offset);
}

function applicationsQuery(opts?: {
  limit?: number;
  offset?: number;
  status?: ApplicationStatus;
  search?: string;
}) {
  const limit = opts?.limit ?? 100;
  const offset = opts?.offset ?? 0;
  const qs = new URLSearchParams({
    ...APPLICATION_ROWS,
    limit: String(limit),
    offset: String(offset),
  });
  if (opts?.status) qs.set('status', opts.status);
  if (opts?.search?.trim()) qs.set('q', opts.search.trim());
  return { qs, limit, offset };
}

function normalizeApplicationsPage(result: ApplicationsPage | null, limit: number, offset: number) {
  return {
    applications: result?.applications ?? [],
    total: result?.total ?? 0,
    limit: result?.limit ?? limit,
    offset: result?.offset ?? offset,
    counts: result?.counts,
  };
}

/** A saved-job queue read must report transport errors, not an empty queue. */
export async function listApplicationsStrict(opts?: {
  limit?: number;
  offset?: number;
  status?: ApplicationStatus;
  search?: string;
}): Promise<ApplicationsPage> {
  const { qs, limit, offset } = applicationsQuery(opts);
  const response = await platformFetchResult<ApplicationsPage>(`/api/jobs/applications?${qs}`);
  if (!response.ok) throw new Error(response.error);
  return normalizeApplicationsPage(response.data, limit, offset);
}

/** The newest applications with pipeline counts, or null when they could not be read. */
export async function fetchApplicationsPage(
  limit: number,
  status?: ApplicationStatus,
  offset = 0,
): Promise<ApplicationsPage | null> {
  const { qs } = applicationsQuery({ limit, offset, ...(status ? { status } : {}) });
  const result = await platformFetchResult<ApplicationsPage>(`/api/jobs/applications?${qs}`);
  return result.ok ? result.data : null;
}

/** Most job ids one by-job lookup may carry (the server rejects more). */
const APPLICATIONS_BY_JOB_LIMIT = 100;

/**
 * The caller's applications for these catalog jobs, however old — the paged
 * list only reaches the newest rows. Null when the read failed, so callers keep
 * what they already show instead of treating the jobs as untracked.
 */
export async function listApplicationsForJobs(jobIds: string[]): Promise<Application[] | null> {
  const ids = [...new Set(jobIds.filter((id) => id && !isLocalId(id)))].slice(
    0,
    APPLICATIONS_BY_JOB_LIMIT,
  );
  if (ids.length === 0) return [];
  const qs = new URLSearchParams({ ...APPLICATION_ROWS, jobIds: ids.join(',') });
  const result = await platformFetchResult<ApplicationsPage>(`/api/jobs/applications?${qs}`);
  return result.ok ? (result.data?.applications ?? []) : null;
}

export type AllApplicationsResult =
  | { ok: true; applications: Application[]; total: number }
  | { ok: false; error: string };

const STRICT_PAGE_SIZE = 100; // server caps larger limits silently
const STRICT_MAX_PAGES = 50;

/**
 * Fetch the COMPLETE application history, failing closed. Unlike
 * `listApplications` (whose transport collapses a 500 into an empty page), any
 * failed page aborts the whole walk — callers exporting legal records must
 * never receive a silently truncated list. A collected-vs-total mismatch after
 * the walk (rows changed mid-walk) triggers one full retry, then an error.
 */
export async function listAllApplicationsStrict(
  onProgress?: (loaded: number, total: number) => void,
): Promise<AllApplicationsResult> {
  const walk = async (): Promise<AllApplicationsResult> => {
    const seen = new Set<string>();
    const applications: Application[] = [];
    let total: number;
    for (let pageIndex = 0; pageIndex < STRICT_MAX_PAGES; pageIndex++) {
      const { qs } = applicationsQuery({ limit: STRICT_PAGE_SIZE, offset: applications.length });
      const res = await platformFetchResult<ApplicationsPage>(`/api/jobs/applications?${qs}`);
      if (!res.ok) return { ok: false, error: res.error };
      const page = res.data;
      if (!page) return { ok: false, error: 'Empty response from the server' };
      total = page.total;
      for (const app of page.applications) {
        if (seen.has(app.id)) continue;
        seen.add(app.id);
        applications.push(app);
      }
      onProgress?.(Math.min(applications.length, total), total);
      // A short page is the end of the collection; the caller verifies the count.
      if (page.applications.length < STRICT_PAGE_SIZE) {
        return { ok: true, applications, total };
      }
    }
    return { ok: false, error: 'Application history is too large to export' };
  };

  const first = await walk();
  if (!first.ok) return first;
  if (first.applications.length === first.total) return first;
  // Collected count disagrees with the server's total (rows created/deleted
  // mid-walk, or an offset shift) — one clean retry, then fail closed.
  const second = await walk();
  if (!second.ok) return second;
  if (second.applications.length === second.total) return second;
  return { ok: false, error: 'Couldn’t load a complete application list — try again.' };
}

export async function createApplication(
  jobId: string,
  status?: ApplicationStatus,
  /** ISO time to backdate a new applied row (spreadsheet imports). */
  appliedAt?: string,
): Promise<JobsResult<Application> & { created?: boolean }> {
  if (isLocalId(jobId)) return { ok: false, status: 404, error: 'not found' };
  const res = await jobsRequest<{ application: Application; created?: boolean }>(
    '/api/jobs/applications',
    {
      method: 'POST',
      body: JSON.stringify({
        jobId,
        ...(status ? { status } : {}),
        ...(appliedAt ? { appliedAt } : {}),
      }),
    },
  );
  if (!res.ok) return res;
  notifyApplicationsChanged([res.data.application.id]);
  return { ok: true, data: res.data.application, created: res.data.created !== false };
}

export interface FirstPartyApplicationInput {
  resumeId?: string;
  resumeVariantId?: string;
  coverLetter?: string;
  answers?: Record<string, unknown>;
  consent: true;
  consentVersion?: string;
  idempotencyKey?: string;
}

interface FirstPartySubmission {
  id: string;
  submittedAt: string;
  updatedAt: string;
}

interface FirstPartyApplicationResult {
  submission: FirstPartySubmission;
  created: boolean;
}

export type FirstPartyApplyResult =
  | { ok: true; data: FirstPartyApplicationResult }
  | JobsRequestError;

export async function applyToPlatformJob(
  jobId: string,
  input: FirstPartyApplicationInput,
  idempotencyKey = input.idempotencyKey,
): Promise<FirstPartyApplyResult> {
  if (isLocalId(jobId)) return { ok: false, status: 404, error: 'not found' };
  const key = idempotencyKey?.trim();
  const body = {
    ...input,
    ...(input.resumeId && isLocalId(input.resumeId) ? { resumeId: undefined } : {}),
    ...(input.resumeVariantId && isLocalId(input.resumeVariantId)
      ? { resumeVariantId: undefined }
      : {}),
  };
  if (body.resumeId === undefined) delete (body as { resumeId?: string }).resumeId;
  if (body.resumeVariantId === undefined) {
    delete (body as { resumeVariantId?: string }).resumeVariantId;
  }
  const res = await jobsRequest<FirstPartyApplicationResult>(
    `/api/jobs/jobs/${encodeURIComponent(jobId)}/apply`,
    {
      method: 'POST',
      ...(key ? { headers: { 'Idempotency-Key': key } } : {}),
      body: JSON.stringify({
        ...body,
        ...(key ? { idempotencyKey: key } : {}),
      }),
    },
  );
  if (res.ok) notifyApplicationsChanged();
  return res;
}

export async function updateWeeklyGoal(
  weeklyGoal: number,
): Promise<JobsResult<{ weeklyGoal: number }>> {
  return jobsRequest<{ weeklyGoal: number }>('/api/jobs/goal', {
    method: 'PUT',
    body: JSON.stringify({ weeklyGoal }),
  });
}

/** A failed update carries the server's row when it refused a stale `expectedUpdatedAt`. */
export type ApplicationUpdateResult =
  | { ok: true; data: Application }
  | { ok: false; status: number; error: string; conflict?: Application };

export async function updateApplication(
  id: string,
  patch: ApplicationPatch,
): Promise<ApplicationUpdateResult> {
  if (isLocalId(id)) return { ok: false, status: 404, error: 'not found' };
  const safePatch = { ...patch };
  if (safePatch.resumeId && isLocalId(safePatch.resumeId)) safePatch.resumeId = null;
  if (safePatch.resumeVariantId && isLocalId(safePatch.resumeVariantId)) {
    safePatch.resumeVariantId = null;
  }
  const res = await jobsRequest<{ application: Application }>(
    `/api/jobs/applications/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(safePatch),
    },
  );
  if (!res.ok) return res;
  if (safePatch.status !== undefined) notifyApplicationsChanged([id]);
  return { ok: true, data: res.data.application };
}

/** One of the signed-in member's applications with its job, or null when it is not theirs. */
export async function getApplication(id: string): Promise<Application | null> {
  if (isLocalId(id)) return null;
  const res = await jobsRequest<{ application: Application }>(
    `/api/jobs/applications/${encodeURIComponent(id)}`,
  );
  if (res.ok) return res.data.application;
  if (res.status === 404) return null;
  throw new Error(res.error);
}

export async function deleteApplication(id: string): Promise<boolean> {
  return (await deleteApplicationResult(id)).ok;
}

export async function deleteApplicationResult(id: string): Promise<JobsResult<null>> {
  if (isLocalId(id))
    return { ok: false, status: 404, error: 'This application is not saved to your account.' };
  const res = await jobsRequest<null>(`/api/jobs/applications/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (res.ok) notifyApplicationsChanged([id]);
  return res;
}
