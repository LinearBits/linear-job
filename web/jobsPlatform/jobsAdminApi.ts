import {
  platformAuthRequest,
  platformFetchStatus,
  requireDocument,
  type FetchResult,
} from '@linearbits/shared/api/client';
import { apiUrl } from '@linearbits/shared/api/request';
import { fetchJobsKpis, type JobsKpis } from '@/lib/jobsPlatform/kpisApi';
import {
  isRoleCategory,
  type AtsProvider,
  type ModerationReasonFilter,
  type OutboxKind,
  type RoleCategory,
} from './jobsVocabulary';

export { fetchJobsKpis, type JobsKpis };

/**
 * The Jobs operator console's client. Every route here is served by Learn's
 * own API (`../linear-job-oss/backend` via `shared/jobcontract`) and gated on `CanManageJobSources`
 * (Site Config manage) — reads included — so the module opens on that grant.
 */

export type WorkerLoop = {
  label: string;
  lastRunAt: string | null;
  runs: number;
  intervalSec: number;
  running: boolean;
};

export type AutoApplyStats = {
  autopilotEnabledProfiles: number;
  kitsReady: number;
  assistedApplications: number;
  creditsGranted: number;
  creditsConsumed: number;
  profilesWithCredits: number;
};

export type IngestSource = {
  source: string;
  kind: string;
  enabled: boolean;
  fetchCap: number;
  priority: number;
  displayName: string;
  description: string;
  homepageUrl: string;
  lastPolledAt: string | null;
  lastSucceededAt: string | null;
  lastError: string;
  boardHealth?: { enabled: number; succeeded: number; failed: number };
  /** Postings the last poll fetched. */
  lastJobCount: number;
  /** Of those, what the market and tech-role filters kept and dropped. */
  lastKeptCount?: number;
  lastSkippedCount?: number;
  /** Least minutes between two polls of a feed. */
  pollIntervalMinutes?: number;
  /** False when the API has no client for this source. */
  implemented?: boolean;
  /** Environment variables a keyed feed needs, and those still unset. */
  credentialEnv?: string[];
  missingCredentials?: string[];
};

/** One source's share of the catalog (a feed key or an ATS provider). */
export type SourceYield = {
  source: string;
  boards: number;
  polledBoards: number;
  discoveredBoards: number;
  failingBoards: number;
  activeJobs: number;
  new24h: number;
  new7d: number;
  new30d: number;
  totalJobs: number;
  lastNewAt: string | null;
};

export type SourceStats = {
  sources: SourceYield[];
  /** Boards each feed registered by linking to them. */
  discoveredBy: Record<string, number>;
  categories: { category: string; activeJobs: number }[];
  totals: SourceYield;
  generatedAt: string;
};

export type IngestMarket = 'us' | 'global';

export type IngestSettings = {
  market: IngestMarket;
  roleCategories: RoleCategory[];
  autoDiscoverBoards: boolean;
  /** JOBS_IT_ONLY on the API service; off, the role categories are not applied. */
  techOnly: boolean;
  /** JOBS_INGEST_ENABLED on the API service; off, nothing polls. */
  ingestEnabled: boolean;
};

export type CompanyBoard = {
  lastListingComplete?: boolean;
  id: string;
  name: string;
  slug: string;
  atsProvider: string;
  /** The board's identifier on its ATS (from its public careers URL). */
  boardToken: string;
  pollEnabled: boolean;
  /** Created by an aggregator feed rather than curated by an operator. */
  autoCreated: boolean;
  logoUrl: string;
  activeJobCount: number;
  lastPolledAt?: string;
  lastPollStatus?: string;
  lastError?: string;
  consecutiveFailures?: number;
  createdAt: string;
};

export type ModeratedJob = {
  id: string;
  title: string;
  department: string;
  companyId: string;
  companyName: string;
  companySlug: string;
  applyUrl: string;
  status: string;
  hidden: boolean;
  moderationReason: string;
  roleCategory: string;
  /** The classifier's verdict today; `other` means not a tech role. */
  suggestedRole: string;
  employerPosting: boolean;
  isCanonical?: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
};

export type OutboxItem = {
  kind: OutboxKind;
  id: string;
  profileId: string;
  toAddress: string;
  subject: string;
  event?: string;
  state: string;
  attempts: number;
  lastError: string;
  nextAttemptAt?: string;
  createdAt: string;
};

export type ExtensionToken = {
  id: string;
  profileId: string;
  email: string;
  name: string;
  tokenPrefix: string;
  lastUsedAt?: string;
  expiresAt: string;
  revokedAt?: string;
  createdAt: string;
};

export type PendingEmployer = {
  organizationId: string;
  name: string;
  claimedDomain: string;
  status: string;
  updatedAt: string;
};

export type Paged<T> = { items: T[]; total: number; limit: number; offset: number };

export type EmailApplyResolution = 'confirmed_sent' | 'confirmed_not_sent';

const INVALID = 'The Jobs API returned an unexpected response.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function failed<T>(status: number, error: string): FetchResult<T> {
  return { ok: false, status, error };
}

function segment(value: string): string {
  return encodeURIComponent(value);
}

/** Reads `{ [key]: T[], total, limit, offset }` into a `Paged<T>`. */
function readPage<T>(res: FetchResult<unknown>, key: string): FetchResult<Paged<T>> {
  if (!res.ok) return res;
  const body = res.data;
  if (!isRecord(body) || !Array.isArray(body[key]) || typeof body.total !== 'number') {
    return failed(res.status, INVALID);
  }
  return {
    ok: true,
    status: res.status,
    data: {
      items: body[key] as T[],
      total: body.total,
      limit: typeof body.limit === 'number' ? body.limit : (body[key] as T[]).length,
      offset: typeof body.offset === 'number' ? body.offset : 0,
    },
  };
}

function pageQuery(params: Record<string, string | number | boolean | undefined>): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue;
    qs.set(key, String(value));
  }
  const text = qs.toString();
  return text ? `?${text}` : '';
}

async function post<T>(path: string, body?: unknown): Promise<FetchResult<T>> {
  return platformAuthRequest<T>(path, {
    method: 'POST',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/** A write the server answers with `{ ok: true }`. */
async function postOk(path: string, body?: unknown): Promise<FetchResult<null>> {
  const res = await post<{ ok?: boolean }>(path, body);
  if (!res.ok) return res;
  return res.data?.ok === true
    ? { ok: true, status: res.status, data: null }
    : failed(res.status, INVALID);
}

/* ---------------------------------- Overview --------------------------------- */

export async function fetchWorkerStatus(): Promise<FetchResult<WorkerLoop[]>> {
  const res = await platformFetchStatus<{ loops?: WorkerLoop[] | null }>(
    '/api/jobs/admin/worker-status',
  );
  if (!res.ok) return res;
  if (!isRecord(res.data)) return failed(res.status, INVALID);
  return { ok: true, status: res.status, data: res.data.loops ?? [] };
}

export async function fetchAutoApplyStats(): Promise<FetchResult<AutoApplyStats>> {
  const res = await platformFetchStatus<AutoApplyStats>('/api/jobs/admin/autoapply-stats');
  return requireDocument(
    res,
    ['assistedApplications', 'creditsGranted', 'creditsConsumed'],
    INVALID,
  );
}

/**
 * Polls the next batch of stalest boards (paced, paused providers skipped) and every
 * feed that is due; 409 while one runs.
 */
export function startJobsPoll() {
  return post<{ status: string }>('/api/jobs/admin/poll');
}

/** Starts one logo-enrichment pass; 409 while one runs. Upgrade-only: never replaces a real logo. */
export function startLogoEnrichment() {
  return post<{ status: string }>('/api/jobs/admin/enrich-logos');
}

/* ----------------------------- Sources & companies ---------------------------- */

export async function listIngestSources(): Promise<FetchResult<IngestSource[]>> {
  const res = await platformFetchStatus<{ sources?: IngestSource[] | null }>('/api/jobs/sources');
  if (!res.ok) return res;
  if (!isRecord(res.data)) return failed(res.status, INVALID);
  return { ok: true, status: res.status, data: res.data.sources ?? [] };
}

export function updateIngestSource(
  source: string,
  patch: { enabled?: boolean; fetchCap?: number; priority?: number; pollIntervalMinutes?: number },
) {
  return platformAuthRequest<{ updated: boolean }>(`/api/jobs/sources/${segment(source)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

/** Polls one feed now, outside its interval; 409 when its terms or credentials refuse. */
export function pollIngestSource(source: string) {
  return post<{ status: string }>(`/api/jobs/sources/${segment(source)}/poll`);
}

function readCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function readYield(value: unknown): SourceYield | null {
  if (!isRecord(value) || typeof value.source !== 'string') return null;
  return {
    source: value.source,
    boards: readCount(value.boards),
    polledBoards: readCount(value.polledBoards),
    discoveredBoards: readCount(value.discoveredBoards),
    failingBoards: readCount(value.failingBoards),
    activeJobs: readCount(value.activeJobs),
    new24h: readCount(value.new24h),
    new7d: readCount(value.new7d),
    new30d: readCount(value.new30d),
    totalJobs: readCount(value.totalJobs),
    lastNewAt: typeof value.lastNewAt === 'string' ? value.lastNewAt : null,
  };
}

/** Where the catalog's jobs come from, per feed and per ATS provider. */
export async function getSourceStats(): Promise<FetchResult<SourceStats>> {
  const res = await platformFetchStatus<unknown>('/api/jobs/admin/source-stats');
  if (!res.ok) return res;
  const body = res.data;
  if (!isRecord(body) || !Array.isArray(body.sources)) return failed(res.status, INVALID);
  const totals = readYield(body.totals);
  if (!totals) return failed(res.status, INVALID);
  const discoveredBy: Record<string, number> = {};
  if (isRecord(body.discoveredBy)) {
    for (const [source, count] of Object.entries(body.discoveredBy)) {
      discoveredBy[source] = readCount(count);
    }
  }
  return {
    ok: true,
    status: res.status,
    data: {
      sources: body.sources.map(readYield).filter((row): row is SourceYield => row !== null),
      discoveredBy,
      categories: Array.isArray(body.categories)
        ? body.categories.flatMap((row) =>
            isRecord(row) && typeof row.category === 'string'
              ? [{ category: row.category, activeJobs: readCount(row.activeJobs) }]
              : [],
          )
        : [],
      totals,
      generatedAt: typeof body.generatedAt === 'string' ? body.generatedAt : '',
    },
  };
}

function readIngestSettings(res: FetchResult<unknown>): FetchResult<IngestSettings> {
  if (!res.ok) return res;
  const body = res.data;
  if (!isRecord(body) || (body.market !== 'us' && body.market !== 'global')) {
    return failed(res.status, INVALID);
  }
  return {
    ok: true,
    status: res.status,
    data: {
      market: body.market,
      roleCategories: Array.isArray(body.roleCategories)
        ? body.roleCategories.filter(isRoleCategory)
        : [],
      autoDiscoverBoards: body.autoDiscoverBoards === true,
      techOnly: body.techOnly === true,
      ingestEnabled: body.ingestEnabled === true,
    },
  };
}

export async function getIngestSettings(): Promise<FetchResult<IngestSettings>> {
  return readIngestSettings(await platformFetchStatus<unknown>('/api/jobs/admin/ingest-settings'));
}

export async function updateIngestSettings(
  patch: Partial<Pick<IngestSettings, 'market' | 'roleCategories' | 'autoDiscoverBoards'>>,
): Promise<FetchResult<IngestSettings>> {
  return readIngestSettings(
    await platformAuthRequest<unknown>('/api/jobs/admin/ingest-settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  );
}

export async function listCompanyBoards(): Promise<FetchResult<CompanyBoard[]>> {
  const res = await platformFetchStatus<CompanyBoard[]>('/api/jobs/companies');
  if (!res.ok) return res;
  return Array.isArray(res.data) ? res : failed(res.status, INVALID);
}

function readCompany(res: FetchResult<{ company?: CompanyBoard }>): FetchResult<CompanyBoard> {
  if (!res.ok) return res;
  return res.data?.company
    ? { ok: true, status: res.status, data: res.data.company }
    : failed(res.status, INVALID);
}

export type CompanyBoardInput = {
  name: string;
  atsProvider: AtsProvider | '';
  boardToken: string;
  careersUrl: string;
};

/**
 * Adds a curated board, or updates the one whose name slugifies the same: the
 * server upserts on the slug, takes the new provider and token, and turns
 * polling back on.
 */
export async function addCompanyBoard(input: CompanyBoardInput) {
  return readCompany(
    await post<{ company?: CompanyBoard }>('/api/jobs/companies', {
      name: input.name.trim(),
      atsProvider: input.atsProvider,
      boardToken: input.boardToken.trim(),
      careersUrl: input.careersUrl.trim(),
    }),
  );
}

/** Edits one board in place; its slug and polling state stay as they are. */
export async function updateCompanyBoard(
  id: string,
  input: Pick<CompanyBoardInput, 'name' | 'atsProvider' | 'boardToken'>,
) {
  return readCompany(
    await platformAuthRequest<{ company?: CompanyBoard }>(`/api/jobs/companies/${segment(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: input.name.trim(),
        atsProvider: input.atsProvider,
        boardToken: input.boardToken.trim(),
      }),
    }),
  );
}

export async function setCompanyPolling(id: string, pollEnabled: boolean) {
  return readCompany(
    await platformAuthRequest<{ company?: CompanyBoard }>(`/api/jobs/companies/${segment(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ pollEnabled }),
    }),
  );
}

export function deleteCompanyBoard(id: string) {
  return platformAuthRequest<null>(`/api/jobs/companies/${segment(id)}`, { method: 'DELETE' });
}

/** Re-polls one board in the background (202). */
export function pollCompanyBoard(id: string) {
  return post<{ status: string }>(`/api/jobs/companies/${segment(id)}/poll`);
}

/** Looks for a missing logo for one board in the background (202). */
export function enrichCompanyLogo(id: string) {
  return post<{ status: string }>(`/api/jobs/companies/${segment(id)}/enrich-logo`);
}

/** A stored logo as an `<img>` src: API paths resolve against the API origin. */
export function companyLogoSrc(logoUrl: string): string | undefined {
  const raw = logoUrl.trim();
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('/api/')) return apiUrl(raw);
  return undefined;
}

/* --------------------------------- Moderation -------------------------------- */

export async function listModeratedJobs(params: {
  reason: ModerationReasonFilter;
  q: string;
  limit: number;
  offset: number;
}): Promise<FetchResult<Paged<ModeratedJob>>> {
  const res = await platformFetchStatus<unknown>(
    `/api/jobs/admin/moderation${pageQuery({
      reason: params.reason,
      q: params.q.trim(),
      limit: params.limit,
      offset: params.offset,
    })}`,
  );
  return readPage<ModeratedJob>(res, 'jobs');
}

/** Shows the job under `roleCategory` and marks it operator-kept. */
export function restoreModeratedJob(jobId: string, roleCategory: RoleCategory) {
  return postOk(`/api/jobs/admin/moderation/${segment(jobId)}/restore`, { roleCategory });
}

/** Hides the job for good (`operator_hidden`); the sweep never restores it. */
export function hideModeratedJob(jobId: string) {
  return postOk(`/api/jobs/admin/moderation/${segment(jobId)}/hide`);
}

/* ----------------------------------- Outbox ---------------------------------- */

export async function listOutbox(params: {
  kind: OutboxKind;
  limit: number;
  offset: number;
}): Promise<FetchResult<Paged<OutboxItem>>> {
  const res = await platformFetchStatus<unknown>(`/api/jobs/admin/outbox${pageQuery(params)}`);
  return readPage<OutboxItem>(res, 'items');
}

/** A fresh attempt budget, due now. Email applications are resolved instead. */
export function retryOutboxItem(kind: Exclude<OutboxKind, 'email_apply'>, id: string) {
  return postOk(`/api/jobs/admin/outbox/${segment(kind)}/${segment(id)}/retry`);
}

export type EmailApplyResolutionResult = {
  operationId: string;
  applicationId: string;
  resolution: EmailApplyResolution;
  applicationState: string;
  creditsBalance: number;
  alreadyResolved: boolean;
};

export async function resolveEmailApply(
  operationId: string,
  input: { resolution: EmailApplyResolution; providerId: string; note: string },
): Promise<FetchResult<EmailApplyResolutionResult>> {
  const res = await post<EmailApplyResolutionResult>(
    `/api/jobs/email-apply-operations/${segment(operationId)}/resolve`,
    {
      resolution: input.resolution,
      note: input.note.trim(),
      ...(input.providerId.trim() ? { providerId: input.providerId.trim() } : {}),
    },
  );
  return requireDocument(res, ['resolution', 'applicationState'], INVALID);
}

/* ------------------------------ Employers & tokens ---------------------------- */

export async function listPendingEmployers(): Promise<FetchResult<PendingEmployer[]>> {
  const res = await platformFetchStatus<{ organizations?: PendingEmployer[] | null }>(
    '/api/jobs/admin/employer-verifications',
  );
  if (!res.ok) return res;
  if (!isRecord(res.data)) return failed(res.status, INVALID);
  return { ok: true, status: res.status, data: res.data.organizations ?? [] };
}

/** Approves (`manual_verified`) or rejects a manual domain-verification request. */
export async function decideEmployerVerification(organizationId: string, approved: boolean) {
  const res = await post<{ status?: string }>(
    `/api/employer/organizations/${segment(organizationId)}/manual-verification/approve`,
    { approved },
  );
  return requireDocument(res, ['status'], INVALID);
}

export async function listExtensionTokens(params: {
  profileId: string;
  active: boolean;
  limit: number;
  offset: number;
}): Promise<FetchResult<Paged<ExtensionToken>>> {
  const res = await platformFetchStatus<unknown>(
    `/api/jobs/admin/extension-tokens${pageQuery({
      profileId: params.profileId.trim(),
      active: params.active ? undefined : 'false',
      limit: params.limit,
      offset: params.offset,
    })}`,
  );
  return readPage<ExtensionToken>(res, 'tokens');
}

export function revokeExtensionToken(id: string) {
  return platformAuthRequest<null>(`/api/jobs/admin/extension-tokens/${segment(id)}`, {
    method: 'DELETE',
  });
}

export type SourceHealthItem = {
  source: string;
  runs24h: number;
  successRuns24h: number;
  errorRuns24h: number;
  fetched24h: number;
  kept24h: number;
  yieldPct: number;
  avgDurationMs: number;
  lastError?: string;
};

export type SourceTestResult = {
  source: string;
  ok: boolean;
  durationMs?: number;
  count?: number;
  samples?: string[];
  error?: string;
  missingCredentials?: string[];
};

export async function getAdminIngestHealth(): Promise<SourceHealthItem[]> {
  const res = await platformFetchStatus<{ health?: SourceHealthItem[] | null }>(
    '/api/jobs/admin/ingest-health',
  );
  if (!res.ok || !isRecord(res.data)) return [];
  return Array.isArray(res.data.health) ? res.data.health : [];
}

export function testAdminSource(source: string) {
  return post<SourceTestResult>(`/api/jobs/admin/sources/${segment(source)}/test`);
}

export type CompanyDiscoveryResponse = {
  discovery: {
    inputUrl: string;
    careersUrl: string;
    provider: string;
    boardToken: string;
    companyName: string;
    method: string;
    liveJobCount: number;
    sampleTitles?: string[];
    summary: string;
  };
  existingCompany?: {
    id: string;
    name: string;
    slug: string;
    atsProvider: string;
    boardToken: string;
  } | null;
};

export type AdminCompanySuggestion = {
  id: string;
  companyName: string;
  careersUrl: string;
  detectedProvider: string;
  detectedToken: string;
  status: 'pending' | 'approved' | 'rejected' | 'duplicate';
  notes: string;
  promotedCompanyId?: string;
  discoverySummary?: string;
  liveJobCount?: number;
  createdAt: string;
  reviewedAt?: string;
};

type DuplicateClusterJob = {
  externalId?: string;
  id: string;
  companyId: string;
  companyName: string;
  provider: string;
  title: string;
  location: string;
  remote: boolean;
  applyUrl: string;
  isCanonical: boolean;
  sourcePriority: number;
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  lastSeenAt: string;
};

export type DuplicateJobCluster = {
  requisitionConflict?: boolean;
  canonicalId: string;
  title: string;
  location: string;
  remote: boolean;
  applyUrl: string;
  sourcePriority: number;
  companyId: string;
  companyName: string;
  primaryProvider: string;
  duplicateCount: number;
  duplicateProviders: string[];
  members: DuplicateClusterJob[];
};

export type DuplicateCompanyCandidate = {
  keepId: string;
  keepName: string;
  keepSlug: string;
  keepProvider: string;
  keepToken: string;
  keepJobs: number;
  mergeId: string;
  mergeName: string;
  mergeSlug: string;
  mergeProvider: string;
  mergeToken: string;
  mergeJobs: number;
  reason: string;
  score: number;
};

export type DedupeSweepReport = {
  scannedJobs: number;
  mergedExact: number;
  mergedFuzzy: number;
  linkedCompanies: number;
};

export function discoverCompanySource(careersUrl: string) {
  return post<CompanyDiscoveryResponse>('/api/jobs/admin/companies/discover', { careersUrl });
}

export async function listCompanySuggestionsAdmin(
  offset = 0,
): Promise<{ suggestions: AdminCompanySuggestion[]; total: number; pending: number }> {
  const res = await platformFetchStatus<{
    suggestions?: AdminCompanySuggestion[] | null;
    total?: number;
    pending?: number;
  }>(`/api/jobs/admin/company-suggestions?limit=25&offset=${offset}`);
  // Throw rather than return []: a failed read rendered as "no suggestions yet".
  if (!res.ok) throw new Error(res.error || 'Could not load company suggestions.');
  if (!isRecord(res.data)) return { suggestions: [], total: 0, pending: 0 };
  const suggestions = Array.isArray(res.data.suggestions) ? res.data.suggestions : [];
  return {
    suggestions,
    total: res.data.total ?? suggestions.length,
    pending: res.data.pending ?? suggestions.filter((item) => item.status === 'pending').length,
  };
}

export function approveCompanySuggestion(
  id: string,
  body?: { companyName?: string; atsProvider?: string; boardToken?: string; careersUrl?: string },
) {
  return post<{ suggestion: AdminCompanySuggestion; company: unknown; pollRequested?: boolean }>(
    `/api/jobs/admin/company-suggestions/${segment(id)}/approve`,
    body ?? {},
  );
}

export function rejectCompanySuggestion(
  id: string,
  body?: { status?: 'rejected' | 'duplicate'; notes?: string },
) {
  return post<{ suggestion: AdminCompanySuggestion }>(
    `/api/jobs/admin/company-suggestions/${segment(id)}/reject`,
    body ?? {},
  );
}

export async function getDuplicatesAdmin(): Promise<{
  jobClusters: DuplicateJobCluster[];
  companyCandidates: DuplicateCompanyCandidate[];
}> {
  const res = await platformFetchStatus<{
    jobClusters?: DuplicateJobCluster[] | null;
    companyCandidates?: DuplicateCompanyCandidate[] | null;
  }>('/api/jobs/admin/duplicates');
  if (!res.ok) throw new Error(res.error || 'Could not load duplicates.');
  if (!isRecord(res.data)) {
    return { jobClusters: [], companyCandidates: [] };
  }
  return {
    jobClusters: Array.isArray(res.data.jobClusters) ? res.data.jobClusters : [],
    companyCandidates: Array.isArray(res.data.companyCandidates) ? res.data.companyCandidates : [],
  };
}

export function runDedupeSweep() {
  return post<{ report: DedupeSweepReport }>('/api/jobs/admin/duplicates/sweep', {});
}

export function mergeJobsManual(winnerId: string, childId: string) {
  return post<{ ok: boolean }>('/api/jobs/admin/duplicates/jobs/merge', { winnerId, childId });
}

export function splitDuplicateJob(winnerId: string, childId: string, reason?: string) {
  return post<{ ok: boolean }>('/api/jobs/admin/duplicates/jobs/split', {
    winnerId,
    childId,
    reason,
  });
}

export function mergeCompaniesManual(keepId: string, mergeId: string) {
  return post<{
    result: { keepId: string; mergeId: string; movedJobs: number; mergedJobs: number };
  }>('/api/jobs/admin/duplicates/companies/merge', { keepId, mergeId });
}

export type CompanyDiscovery = {
  id: string;
  company: string;
  websiteUrl: string;
  boardId: string;
  state: 'queued' | 'running' | 'watching' | 'needs_website' | 'retry' | 'paused' | 'unsupported';
  detail: string;
  attempts: number;
  applications: number;
  sources?: string[];
  observations?: { source: string; sampleUrl: string; lastSeenAt: string }[];
  nextAttemptAt: string;
  lastCheckedAt: string | null;
  leaseUntil?: string;
};

export function listCompanyDiscovery(q: string, offset = 0) {
  return platformFetchStatus<{ items: CompanyDiscovery[]; total?: number }>(
    `/api/jobs/admin/company-discovery?q=${encodeURIComponent(q)}&offset=${offset}`,
  );
}

export function updateCompanyDiscovery(id: string, action: 'retry' | 'pause', websiteUrl = '') {
  return platformAuthRequest<{ ok: boolean }>(`/api/jobs/admin/company-discovery/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ action, websiteUrl }),
  });
}
