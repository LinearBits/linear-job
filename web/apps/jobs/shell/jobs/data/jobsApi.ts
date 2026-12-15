import { platformFetch } from '@jobs/platform/api/platformClient';
import { ApiRequestError, platformFetchResult } from '@jobs/platform/api/platformClient';
import { NETWORK_ERROR_MESSAGE } from '@linearbits/shared/api/request';
import type {
  Application,
  ApplicationPatch,
  ApplicationLeadFields,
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
import { buildJobSearchQuery } from './jobSearchQuery';

export * from './jobSearchQuery';

export type {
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

function hasJobCatalogFilter(filter: JobSearchQuery): boolean {
  return Boolean(
    filter.q ||
    filter.roles?.length ||
    filter.country ||
    filter.company ||
    filter.remote ||
    filter.source ||
    filter.location ||
    filter.department ||
    filter.workMode ||
    filter.employmentType ||
    filter.employmentTypes?.length ||
    filter.contractTypes?.length ||
    filter.payUnit ||
    filter.seniority ||
    filter.salaryMin !== undefined ||
    filter.salaryMax !== undefined ||
    filter.salaryCurrency ||
    filter.sponsorship ||
    filter.benefits?.length ||
    filter.industry ||
    filter.companySize ||
    filter.applicationChannel ||
    filter.postedWithinDays ||
    filter.postedWithinHours ||
    filter.excludedCompanies?.length ||
    filter.excludedSkills?.length ||
    filter.changedWithinDays ||
    filter.ghostRisk ||
    filter.resumeId ||
    filter.matchFloor !== undefined ||
    (filter.status && filter.status !== 'active') ||
    (filter.sort && filter.sort !== 'fresh') ||
    filter.skills?.length ||
    (filter.lat !== undefined && filter.lng !== undefined && filter.radiusKm !== undefined) ||
    filter.includeRemote === false,
  );
}

export async function listJobs(
  filter: JobSearchQuery = {},
  opts: { signal?: AbortSignal } = {},
): Promise<JobsPage> {
  // Credentialed even for plain browsing: the catalog answers only the module's
  // audience, and a cloud résumé scope needs the session cookie besides.
  const outcome = await platformFetchResult<JobsPage>(
    `/api/jobs/jobs${buildJobSearchQuery(filter)}`,
    {
      ...(opts.signal ? { signal: opts.signal } : {}),
    },
  );
  if (opts.signal?.aborted) {
    throw new DOMException('The operation was aborted.', 'AbortError');
  }
  const demoEnabled = demoJobsEnabled();
  if (!outcome.ok && !demoEnabled) {
    throw new ApiRequestError(outcome.error, outcome.status);
  }
  const result = outcome.ok ? outcome.data : null;
  if (result && (result.total > 0 || !demoEnabled || hasJobCatalogFilter(filter))) {
    return result;
  }
  if (demoEnabled) return localJobsPage(filter);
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
  const result = await platformFetch<JobStats>('/api/jobs/stats');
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

/** Error branch of a jobsRequest, plus structured fields some endpoints attach. */
interface JobsRequestError {
  ok: false;
  status: number;
  error: string;
  /** Required screening questions still unanswered (first-party apply 400s). */
  missingQuestionIds?: string[];
  /** The application as saved elsewhere, when a PATCH's expectedUpdatedAt was stale (409). */
  conflict?: Application;
}

const JOBS_REQUEST_TIMEOUT_MS = 30_000;

/**
 * {@link platformFetchResult} for writes that show the server's refusal (403
 * upgrade hints, 409s): a 401 reaches the session signal, a 5xx reads as the
 * generic server message, and unanswered screening questions come through.
 */
async function jobsRequest<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = JOBS_REQUEST_TIMEOUT_MS,
): Promise<{ ok: true; data: T } | JobsRequestError> {
  let missingQuestionIds: string[] = [];
  let conflict: Application | undefined;
  try {
    const outcome = await platformFetchResult<T>(path, {
      ...init,
      timeoutMs,
      onErrorBody: (body) => {
        const fields = body as {
          missingQuestionIds?: unknown;
          code?: unknown;
          application?: unknown;
        };
        const ids = fields?.missingQuestionIds;
        if (Array.isArray(ids)) missingQuestionIds = ids.filter((id) => typeof id === 'string');
        const current = fields?.application as Partial<Application> | null | undefined;
        if (fields?.code === 'conflict' && typeof current?.id === 'string') {
          conflict = current as Application;
        }
      },
    });
    if (outcome.ok) return { ok: true, data: outcome.data as T };
    return {
      ok: false,
      status: outcome.status,
      error: outcome.error,
      ...(missingQuestionIds.length > 0 ? { missingQuestionIds } : {}),
      ...(conflict && outcome.status === 409 ? { conflict } : {}),
    };
  } catch {
    // The caller cancelled the request.
    return { ok: false, status: 0, error: NETWORK_ERROR_MESSAGE };
  }
}

/**
 * Pipeline-wide status breakdown, independent of the requested page. Absent for
 * guests, whose applications only ever exist client-side.
 */
export interface ApplicationCounts {
  tentative?: number;
  no_response?: number;
  total: number;
  saved: number;
  applied: number;
  interviewing: number;
  offer: number;
  accepted?: number;
  rejected: number;
  withdrawn: number;
  appliedLast7: number;
  appliedLast30: number;
}

export interface ApplicationsPage {
  applications: Application[];
  total: number;
  limit: number;
  offset: number;
  counts?: ApplicationCounts | undefined;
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
): Promise<ApplicationsPage | null> {
  const qs = new URLSearchParams({ limit: String(limit), offset: '0' });
  if (status) qs.set('status', status);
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
  const qs = new URLSearchParams({ jobIds: ids.join(',') });
  const result = await platformFetchResult<ApplicationsPage>(`/api/jobs/applications?${qs}`);
  return result.ok ? (result.data?.applications ?? []) : null;
}

export type AllApplicationsResult =
  { ok: true; applications: Application[]; total: number } | { ok: false; error: string };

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
      const qs = new URLSearchParams({
        limit: String(STRICT_PAGE_SIZE),
        offset: String(applications.length),
      });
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
  { ok: true; data: FirstPartyApplicationResult } | JobsRequestError;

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

export interface ManualApplicationInput extends Omit<ApplicationLeadFields, 'snoozedUntil'> {
  title: string;
  company: string;
  location?: string;
  url?: string;
  status?: ApplicationStatus;
  notes?: string;
}

export async function createManualApplication(
  input: ManualApplicationInput,
): Promise<JobsResult<Application>> {
  const res = await jobsRequest<{ application: Application }>('/api/jobs/applications/manual', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  if (!res.ok) return res;
  notifyApplicationsChanged([res.data.application.id]);
  return { ok: true, data: res.data.application };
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
  return res.ok ? res.data.application : null;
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

export type ContactRelationship =
  | 'unknown'
  | 'recruiter'
  | 'hiring_manager'
  | 'referral'
  | 'colleague'
  | 'alum'
  | 'friend'
  | 'staffing_agency'
  | 'founder';

export type ContactLeadStatus = 'new' | 'reached_out' | 'replied' | 'referred' | 'active' | 'cold';

export interface JobContact {
  id: string;
  companyId?: string;
  companyName: string;
  fullName: string;
  role: string;
  email: string;
  linkedinUrl: string;
  relationship: ContactRelationship;
  source: 'manual' | 'import' | 'mail_thread' | 'interview_event' | 'extension' | 'linkedin';
  leadStatus?: ContactLeadStatus | string;
  nextFollowUpAt?: string | null;
  tags?: string[];
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface ContactTouch {
  id: number;
  contactId: string;
  applicationId?: string;
  channel: 'email' | 'linkedin' | 'call' | 'meeting' | 'other';
  direction: 'inbound' | 'outbound';
  summary: string;
  occurredAt: string;
  followUpAt?: string;
}

export interface FollowUp {
  id: number;
  contactId: string;
  applicationId?: string;
  channel: string;
  summary: string;
  followUpAt: string;
  contactName: string;
  companyName: string;
}

const CONTACTS_PAGE_MAX = 200;

export async function listContacts(
  filter: {
    applicationId?: string;
    companyId?: string;
    requireFresh?: boolean;
  } = {},
): Promise<JobContact[]> {
  // The list is paged (50 by default); one application's or company's contacts fit in the largest page.
  const qs = new URLSearchParams({ limit: String(CONTACTS_PAGE_MAX) });
  if (filter.applicationId) qs.set('applicationId', filter.applicationId);
  if (filter.companyId) qs.set('companyId', filter.companyId);
  const result = await platformFetch<{ contacts: JobContact[] }>(`/api/jobs/contacts?${qs}`);
  if (filter.requireFresh && !result) {
    throw new Error('Could not read contacts.');
  }
  return result?.contacts ?? [];
}

export async function createContact(
  input: Pick<JobContact, 'companyName' | 'fullName'> &
    Partial<
      Pick<
        JobContact,
        | 'companyId'
        | 'role'
        | 'email'
        | 'linkedinUrl'
        | 'relationship'
        | 'leadStatus'
        | 'nextFollowUpAt'
        | 'tags'
        | 'notes'
      >
    >,
): Promise<JobsResult<JobContact>> {
  const res = await jobsRequest<{ contact: JobContact }>('/api/jobs/contacts', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return res.ok ? { ok: true, data: res.data.contact } : res;
}

/** Patches only the fields given; the contact changes on every application it is attached to. */
export async function updateContact(
  contactId: string,
  patch: Partial<
    Pick<
      JobContact,
      | 'companyId'
      | 'companyName'
      | 'fullName'
      | 'role'
      | 'email'
      | 'linkedinUrl'
      | 'relationship'
      | 'leadStatus'
      | 'nextFollowUpAt'
      | 'tags'
      | 'notes'
    >
  >,
): Promise<JobsResult<JobContact>> {
  if (isLocalId(contactId)) return { ok: false, status: 404, error: 'not found' };
  const res = await jobsRequest<{ contact: JobContact }>(
    `/api/jobs/contacts/${encodeURIComponent(contactId)}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
  );
  return res.ok ? { ok: true, data: res.data.contact } : res;
}

/** Deletes the contact from the account — every application loses it, unlike a detach. */
export async function deleteContact(contactId: string): Promise<JobsResult<null>> {
  if (isLocalId(contactId)) return { ok: false, status: 404, error: 'not found' };
  const res = await jobsRequest<{ deleted: boolean }>(
    `/api/jobs/contacts/${encodeURIComponent(contactId)}`,
    { method: 'DELETE' },
  );
  return res.ok ? { ok: true, data: null } : res;
}

export async function setApplicationContact(
  applicationId: string,
  contactId: string,
  action: 'attach' | 'detach' = 'attach',
): Promise<JobsResult<null>> {
  if (isLocalId(applicationId) || isLocalId(contactId)) {
    return { ok: false, status: 404, error: 'not found' };
  }
  return jobsRequest<null>(`/api/jobs/applications/${encodeURIComponent(applicationId)}/contacts`, {
    method: 'POST',
    body: JSON.stringify({ contactId, action }),
  });
}

export async function createContactTouch(
  contactId: string,
  input: {
    applicationId?: string;
    channel: ContactTouch['channel'];
    direction?: ContactTouch['direction'];
    summary: string;
    followUpAt?: string;
  },
): Promise<JobsResult<ContactTouch>> {
  if (isLocalId(contactId)) return { ok: false, status: 404, error: 'not found' };
  const body = {
    ...input,
    ...(input.applicationId && isLocalId(input.applicationId) ? { applicationId: undefined } : {}),
  };
  if (body.applicationId === undefined) delete (body as { applicationId?: string }).applicationId;
  const res = await jobsRequest<{ touch: ContactTouch }>(
    `/api/jobs/contacts/${encodeURIComponent(contactId)}/touches`,
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
  );
  return res.ok ? { ok: true, data: res.data.touch } : res;
}

export async function listFollowUps(
  applicationId?: string,
  { requireFresh = false }: { requireFresh?: boolean } = {},
): Promise<FollowUp[]> {
  // Scope to one application when known so an expanded card fetches only its own
  // reminders instead of the user's entire follow-up set.
  const query = applicationId ? `?applicationId=${encodeURIComponent(applicationId)}` : '';
  const result = await platformFetch<{ followUps: FollowUp[] }>(`/api/jobs/follow-ups${query}`);
  if (requireFresh && !result) {
    throw new Error('Could not read follow-ups.');
  }
  return result?.followUps ?? [];
}

export async function matchJobs(resumeId: string, jobIds: string[]): Promise<MatchMap | null> {
  if (isLocalId(resumeId)) return null;
  const ids = Array.from(new Set(jobIds.filter((id) => !isLocalId(id))));
  if (ids.length === 0) return {};
  const batches = Array.from({ length: Math.ceil(ids.length / 100) }, (_, index) =>
    ids.slice(index * 100, index * 100 + 100),
  );
  const results = await Promise.all(
    batches.map((jobIds) =>
      platformFetch<{ matches: MatchMap }>('/api/jobs/match', {
        method: 'POST',
        body: JSON.stringify({ resumeId, jobIds }),
      }),
    ),
  );
  if (results.every((result) => result === null)) return null;
  return Object.assign(
    {},
    ...results
      .filter((result): result is { matches: MatchMap } => !!result)
      .map((result) => result.matches),
  );
}

// ---------------------------------------------------------------------------
// Saved searches (server-backed subscriptions with independent alerting).
// ---------------------------------------------------------------------------

export type SavedSearchCadence = 'instant' | 'hourly' | 'daily' | 'off';

/** A named, independently-alerting search subscription. `filter` is a serialized JobSearchQuery. */
export interface SavedSearch {
  id: string;
  name: string;
  filter: JobSearchQuery;
  resumeId?: string;
  matchFloor: number;
  channels: string[];
  cadence: SavedSearchCadence;
  priorityAlerts?: boolean;
  quietStart?: number;
  quietEnd?: number;
  timezone: string;
  dailyCap: number;
  lastAlertAt?: string;
  cursorAt: string;
  active: boolean;
  hitCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SavedSearchInput {
  name: string;
  filter?: JobSearchQuery;
  resumeId?: string | null;
  matchFloor?: number;
  channels?: string[];
  cadence?: SavedSearchCadence;
  priorityAlerts?: boolean;
  quietStart?: number | null;
  quietEnd?: number | null;
  timezone?: string;
  dailyCap?: number;
  active?: boolean;
}

export async function listSavedSearches(): Promise<SavedSearch[]> {
  const res = await platformFetch<{ savedSearches: SavedSearch[] }>('/api/jobs/saved-searches', {
    auth: true,
  });
  return res?.savedSearches ?? [];
}

export async function listSavedSearchSettings(): Promise<{
  savedSearches: SavedSearch[];
  priorityAlertsAvailable: boolean;
}> {
  const res = await platformFetchResult<{
    savedSearches: SavedSearch[];
    priorityAlertsAvailable?: boolean;
  }>('/api/jobs/saved-searches', { auth: true });
  if (!res.ok) throw new Error(res.error);
  return {
    savedSearches: res.data?.savedSearches ?? [],
    priorityAlertsAvailable: res.data?.priorityAlertsAvailable === true,
  };
}

/** Like {@link listSavedSearches}, but rejects when the list could not be read. */
export async function listSavedSearchesStrict(): Promise<SavedSearch[]> {
  return (await listSavedSearchSettings()).savedSearches;
}

export async function createSavedSearch(input: SavedSearchInput): Promise<JobsResult<SavedSearch>> {
  const body = {
    ...input,
    ...(input.resumeId && isLocalId(input.resumeId) ? { resumeId: null } : {}),
  };
  const res = await jobsRequest<{ savedSearch: SavedSearch }>('/api/jobs/saved-searches', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (!res.ok) return res;
  return { ok: true, data: res.data.savedSearch };
}

export async function updateSavedSearch(
  id: string,
  patch: Partial<SavedSearchInput>,
): Promise<JobsResult<SavedSearch>> {
  if (isLocalId(id)) return { ok: false, status: 404, error: 'not found' };
  const body = {
    ...patch,
    ...(patch.resumeId && isLocalId(patch.resumeId) ? { resumeId: null } : {}),
  };
  const res = await jobsRequest<{ savedSearch: SavedSearch }>(
    `/api/jobs/saved-searches/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(body),
    },
  );
  if (!res.ok) return res;
  return { ok: true, data: res.data.savedSearch };
}

export async function deleteSavedSearch(id: string): Promise<boolean> {
  if (isLocalId(id)) return false;
  const res = await jobsRequest<{ deleted: boolean }>(
    `/api/jobs/saved-searches/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    },
  );
  return res.ok;
}

export interface SavedSearchPreview {
  jobs: JobSummary[];
  total: number;
}

/** The jobs that would trigger this saved search's alert right now (read-only, capped server-side). */
export async function previewSavedSearch(id: string): Promise<JobsResult<SavedSearchPreview>> {
  if (isLocalId(id)) return { ok: false, status: 404, error: 'Sign in to preview matches' };
  const res = await jobsRequest<{ jobs?: JobSummary[] | null; total?: number }>(
    `/api/jobs/saved-searches/${encodeURIComponent(id)}/preview`,
  );
  if (!res.ok) return res;
  const jobs = res.data?.jobs ?? [];
  return { ok: true, data: { jobs, total: res.data?.total ?? jobs.length } };
}
