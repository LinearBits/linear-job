import { platformFetch, platformFetchResult } from '@jobs/platform/api/platformClient';
import type {
  ApplicationEventItem,
  CompBenchmarkResult,
  CompanySuggestionRecord,
  CompanyWatchRecord,
  CountryFacetItem,
  DueReminderItem,
  GlobalMarketTrends,
  InterviewPrepNoteRecord,
  JobBookmarkItem,
  JobMuteItem,
  JobOfferRecord,
  JobSignalsBreakdown,
  JobSourceSighting,
  JobSponsorshipAnalysis,
  SavedSearchFeedConfig,
  SearchFunnelAnalytics,
  SimilarJobItem,
  SkillGapReport,
  StaleApplicationNudge,
} from './featuresTypes';

export {
  actOnFollowUp,
  fetchRoleFastTrackPlaybook,
  getDailyBattlePlan,
  listFollowUpQueue,
} from './followUpApi';
export type {
  DailyBattlePlan,
  FastHirePlaybook,
  FollowUpQueueItem,
  OutreachScript,
  PeopleSearchLink,
  RoleFastTrackPlaybook,
  SprintTask,
  WarmContactMatch,
} from './followUpApi';
export { getPipelineVelocity } from './pipelineVelocityApi';
export type {
  FunnelDiagnosticTip,
  JobTypeConversionStat,
  LeadSourceConversionStat,
  PipelineVelocityReport,
} from './pipelineVelocityApi';
export {
  applyMailExtractedAction,
  auditSavedAnswers,
  autofixAIApplyPreflight,
  buildNegotiationPlan,
  checkReapplyConflicts,
  createJobPrepPlan,
  getAIApplyATSHealth,
  getApplicationOffer,
  getMailExtractedActions,
  getNetworkOverview,
  getWeeklyCareerReport,
  listInterviewLoops,
  quickContactOutreach,
  testSavedSearchWebhook,
  weeklyCareerReportExportPath,
} from './featuresNetworkReportsApi';
export type {
  ATSProviderHealth,
  AnswerAuditIssue,
  AnswerAuditReport,
  ApplicationEventItem,
  CareerLaunchpadResponse,
  CompBenchmarkResult,
  CompanySuggestionRecord,
  CompanyWatchRecord,
  CountryFacetItem,
  DueReminderItem,
  ExtractedMailActions,
  GlobalMarketTrends,
  InterviewLoopApp,
  InterviewPrepNoteRecord,
  JobBookmarkItem,
  JobMuteItem,
  JobOfferRecord,
  JobSignalsBreakdown,
  JobSourceSighting,
  JobSponsorshipAnalysis,
  NegotiationPlan,
  NetworkContactOverview,
  NetworkFilter,
  NetworkOverviewPage,
  NetworkOverviewQuery,
  PrepChecklistItem,
  ReapplyConflict,
  SavedSearchFeedConfig,
  SearchFunnelAnalytics,
  SimilarJobItem,
  SiteCooldownHealth,
  SkillGapReport,
  StaleApplicationNudge,
  WebhookTestResult,
  WeeklyCareerReport,
} from './featuresTypes';

export async function listCountryFacets(status = 'active'): Promise<CountryFacetItem[]> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : '';
  const res = await platformFetch<{ countries: CountryFacetItem[] }>(
    `/api/jobs/facets/countries${qs}`,
  );
  return res?.countries ?? [];
}

/** One page of every collection's bookmarks; `null` when the request failed. */
export async function listJobBookmarksPage(
  limit: number,
  offset: number,
): Promise<JobBookmarkItem[] | null> {
  const res = await platformFetch<{ bookmarks: JobBookmarkItem[] }>(
    `/api/jobs/bookmarks?limit=${limit}&offset=${offset}`,
  );
  return res ? (res.bookmarks ?? []) : null;
}

export function upsertJobBookmark(body: {
  jobId: string;
  collection?: string;
  note?: string;
  priority?: number;
}) {
  return platformFetchResult<{ bookmark: JobBookmarkItem }>('/api/jobs/bookmarks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function deleteJobBookmark(jobId: string) {
  return platformFetchResult<{ deleted: boolean }>(
    `/api/jobs/bookmarks/${encodeURIComponent(jobId)}`,
    {
      method: 'DELETE',
    },
  );
}

export function updateSavedSearchFeed(
  searchId: string,
  body: { enableFeed: boolean; rotateToken?: boolean; webhookUrl?: string },
) {
  return platformFetchResult<{ feed: SavedSearchFeedConfig }>(
    `/api/jobs/saved-searches/${encodeURIComponent(searchId)}/feed`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
}

export async function listSimilarJobs(
  jobId: string,
  limit = 8,
  signal?: AbortSignal,
): Promise<SimilarJobItem[]> {
  const path = `/api/jobs/jobs/${encodeURIComponent(jobId)}/similar?limit=${limit}`;
  const res = await (signal
    ? platformFetch<{ jobs: SimilarJobItem[] }>(path, { signal })
    : platformFetch<{ jobs: SimilarJobItem[] }>(path));
  return res?.jobs ?? [];
}

/** The account's mutes; null when the read failed (not "none"). */
export async function listJobMutes(): Promise<JobMuteItem[] | null> {
  const res = await platformFetch<{ mutes: JobMuteItem[] }>('/api/jobs/mutes');
  return res ? (res.mutes ?? []) : null;
}

export function upsertJobMute(body: {
  kind: 'job' | 'company' | 'keyword';
  targetId?: string;
  targetValue?: string;
  reason?: string;
  /** Job mutes only: why, which softly ranks similar roles lower. */
  reasonCode?: 'seniority' | 'location' | 'pay' | 'role' | 'company' | 'not_interested';
}) {
  return platformFetchResult<{ mute: JobMuteItem }>('/api/jobs/mutes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function deleteJobMute(id: string) {
  return platformFetchResult<{ deleted: boolean }>(`/api/jobs/mutes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function listJobSourceSightings(
  jobId: string,
  signal?: AbortSignal,
): Promise<{ canonicalJobId: string; sources: JobSourceSighting[] } | null> {
  const path = `/api/jobs/jobs/${encodeURIComponent(jobId)}/sources`;
  return signal
    ? platformFetch<{ canonicalJobId: string; sources: JobSourceSighting[] }>(path, { signal })
    : platformFetch<{ canonicalJobId: string; sources: JobSourceSighting[] }>(path);
}

export async function getJobSignals(
  jobId: string,
  signal?: AbortSignal,
): Promise<JobSignalsBreakdown | null> {
  const path = `/api/jobs/jobs/${encodeURIComponent(jobId)}/signals`;
  const res = await (signal
    ? platformFetch<{ signals: JobSignalsBreakdown }>(path, { signal })
    : platformFetch<{ signals: JobSignalsBreakdown }>(path));
  return res?.signals ?? null;
}

export async function getCompBenchmark(
  params: {
    roleCategory?: string;
    country?: string;
    seniority?: string;
    currency?: string;
    offered?: number;
  },
  signal?: AbortSignal,
): Promise<CompBenchmarkResult | null> {
  const sp = new URLSearchParams();
  if (params.roleCategory) sp.set('roleCategory', params.roleCategory);
  if (params.country) sp.set('country', params.country);
  if (params.seniority) sp.set('seniority', params.seniority);
  if (params.currency) sp.set('currency', params.currency);
  if (params.offered && params.offered > 0) sp.set('offered', String(Math.round(params.offered)));
  const path = `/api/jobs/comp/benchmark?${sp}`;
  const res = await (signal
    ? platformFetch<{ benchmark: CompBenchmarkResult }>(path, { signal })
    : platformFetch<{ benchmark: CompBenchmarkResult }>(path));
  return res?.benchmark ?? null;
}

export async function getJobSponsorship(
  jobId: string,
  signal?: AbortSignal,
): Promise<JobSponsorshipAnalysis | null> {
  const path = `/api/jobs/jobs/${encodeURIComponent(jobId)}/sponsorship`;
  const res = await (signal
    ? platformFetch<{ sponsorship: JobSponsorshipAnalysis }>(path, { signal })
    : platformFetch<{ sponsorship: JobSponsorshipAnalysis }>(path));
  return res?.sponsorship ?? null;
}

/** One application's logged events; rejects when the read fails, so callers can offer a retry. */
export async function listApplicationTimeline(appId: string): Promise<ApplicationEventItem[]> {
  const res = await platformFetchResult<{ events: ApplicationEventItem[] }>(
    `/api/jobs/applications/${encodeURIComponent(appId)}/timeline`,
  );
  if (!res.ok) throw new Error(res.error);
  return res.data?.events ?? [];
}

/** Stage moves are logged by the server; clients log notes, calls and outreach. */
export function addApplicationTimelineEvent(
  appId: string,
  body: { kind?: 'note' | 'call' | 'outreach'; note: string },
) {
  return platformFetchResult<{ event: ApplicationEventItem }>(
    `/api/jobs/applications/${encodeURIComponent(appId)}/timeline`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
}

/** One application's reminders; rejects when they could not be read. */
export async function listApplicationReminders(appId: string): Promise<ApplicationEventItem[]> {
  const res = await platformFetchResult<{ reminders: ApplicationEventItem[] }>(
    `/api/jobs/applications/${encodeURIComponent(appId)}/reminders`,
  );
  if (!res.ok) throw new Error(res.error);
  return res.data?.reminders ?? [];
}

export function addApplicationReminder(appId: string, body: { note: string; dueAt?: string }) {
  return platformFetchResult<{ reminder: ApplicationEventItem }>(
    `/api/jobs/applications/${encodeURIComponent(appId)}/reminders`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
}

export function completeApplicationReminder(id: string) {
  return platformFetchResult<{ completed: boolean }>(
    `/api/jobs/reminders/${encodeURIComponent(id)}/complete`,
    { method: 'POST' },
  );
}

export async function getPipelineNudges(): Promise<{
  reminders: DueReminderItem[];
  staleApplications: StaleApplicationNudge[];
}> {
  const res = await platformFetch<{
    reminders: DueReminderItem[];
    staleApplications: StaleApplicationNudge[];
  }>('/api/jobs/pipeline/nudges');
  return {
    reminders: res?.reminders ?? [],
    staleApplications: res?.staleApplications ?? [],
  };
}

/** The account's offers; null when the read failed (not "none"). */
export async function listJobOffers(): Promise<JobOfferRecord[] | null> {
  const res = await platformFetch<{ offers: JobOfferRecord[] }>('/api/jobs/offers');
  return res ? (res.offers ?? []) : null;
}

export function createJobOffer(
  body: Partial<JobOfferRecord> & { companyName: string; roleTitle: string },
) {
  return platformFetchResult<{ offer: JobOfferRecord }>('/api/jobs/offers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function updateJobOffer(id: string, body: Partial<JobOfferRecord>) {
  return platformFetchResult<{ offer: JobOfferRecord }>(
    `/api/jobs/offers/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
}

export function deleteJobOffer(id: string) {
  return platformFetchResult<{ deleted: boolean }>(`/api/jobs/offers/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

/** Interview rounds; rejects when they could not be read. */
export async function listInterviewPrepNotes(appId?: string): Promise<InterviewPrepNoteRecord[]> {
  const path = appId
    ? `/api/jobs/applications/${encodeURIComponent(appId)}/prep`
    : '/api/jobs/prep';
  const res = await platformFetchResult<{ notes: InterviewPrepNoteRecord[] }>(path);
  if (!res.ok) throw new Error(res.error);
  return res.data?.notes ?? [];
}

export function createInterviewPrepNote(
  appId: string,
  body: {
    roundName: string;
    roundType?: string;
    scheduledAt?: string;
    interviewers?: string;
    questionsAsked?: string;
    notes?: string;
    rating?: number;
    outcome?: string;
  },
) {
  return platformFetchResult<{ note: InterviewPrepNoteRecord }>(
    `/api/jobs/applications/${encodeURIComponent(appId)}/prep`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
}

export function updateInterviewPrepNote(id: string, body: Partial<InterviewPrepNoteRecord>) {
  return platformFetchResult<{ note: InterviewPrepNoteRecord }>(
    `/api/jobs/prep/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
}

export function deleteInterviewPrepNote(id: string) {
  return platformFetchResult<{ deleted: boolean }>(`/api/jobs/prep/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function applicationsExportPath(format: 'csv' | 'json' = 'csv', status = ''): string {
  const sp = new URLSearchParams({ format });
  if (status) sp.set('status', status);
  return `/api/jobs/applications/export?${sp}`;
}

export function runJobSkillGap(jobId: string, resumeId?: string) {
  return platformFetchResult<{ skillGap: SkillGapReport }>(
    `/api/jobs/jobs/${encodeURIComponent(jobId)}/skill-gap`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(resumeId ? { resumeId } : {}),
    },
  );
}

/** The account's company watches; null when the read failed (not "none"). */
export async function listCompanyWatches(): Promise<CompanyWatchRecord[] | null> {
  const res = await platformFetch<{ watches: CompanyWatchRecord[] }>('/api/jobs/company-watches');
  return res ? (res.watches ?? []) : null;
}

export function upsertCompanyWatch(body: {
  companyId: string;
  roleCategories?: string[];
  remoteOnly?: boolean;
  keyword?: string;
}) {
  return platformFetchResult<{ watch: CompanyWatchRecord }>('/api/jobs/company-watches', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function deleteCompanyWatch(companyId: string) {
  return platformFetchResult<{ deleted: boolean }>(
    `/api/jobs/company-watches/${encodeURIComponent(companyId)}`,
    { method: 'DELETE' },
  );
}

export async function getAnalyticsFunnel(days = 60): Promise<SearchFunnelAnalytics | null> {
  const res = await platformFetch<{ funnel: SearchFunnelAnalytics }>(
    `/api/jobs/analytics/funnel?days=${days}`,
  );
  return res?.funnel ?? null;
}

export async function listCompanySuggestions(): Promise<CompanySuggestionRecord[]> {
  const res = await platformFetch<{ suggestions: CompanySuggestionRecord[] }>(
    '/api/jobs/companies/suggest',
  );
  return res?.suggestions ?? [];
}

export function createCompanySuggestion(body: {
  companyName: string;
  careersUrl: string;
  notes?: string;
  verifyLive?: boolean;
}) {
  return platformFetchResult<{ suggestion: CompanySuggestionRecord; pollRequested?: boolean }>(
    '/api/jobs/companies/suggest',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
}

export async function getGlobalMarketTrends(
  days = 14,
  country = '',
): Promise<GlobalMarketTrends | null> {
  const sp = new URLSearchParams({ days: String(days) });
  if (country) sp.set('country', country);
  const res = await platformFetch<{ trends: GlobalMarketTrends }>(`/api/jobs/market/trends?${sp}`);
  return res?.trends ?? null;
}
