import {
  ApiRequestError,
  platformFetch,
  platformFetchResult,
} from '@jobs/platform/api/platformClient';

export * from './followUpApi';
export * from './pipelineVelocityApi';

export interface CountryFacetItem {
  country: string;
  count: number;
}

export interface JobBookmarkItem {
  id: string;
  jobId: string;
  collection: string;
  note: string;
  priority: number;
  title?: string;
  companyName?: string;
  companySlug?: string;
  companyLogoUrl?: string;
  location?: string;
  remote?: boolean;
  jobStatus?: string;
  applyUrl?: string;
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  roleCategory?: string;
  createdAt: string;
  updatedAt: string;
}

export interface JobMuteItem {
  id: string;
  kind: 'job' | 'company' | 'keyword';
  targetId?: string;
  targetValue?: string;
  reason?: string;
  createdAt: string;
}

export interface JobSourceSighting {
  id: number;
  canonicalJobId: string;
  sourceJobId: string;
  source: string;
  companyName: string;
  externalId: string;
  applyUrl: string;
  jobStatus: string;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface SimilarJobItem {
  id: string;
  companyId: string;
  companyName: string;
  companySlug: string;
  companyAtsProvider: string;
  companyLogoUrl?: string;
  title: string;
  location: string;
  remote: boolean;
  department: string;
  roleCategory: string;
  seniority: string;
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  applyUrl: string;
  ghostScore: number;
  skills: string[];
  postedAt?: string;
  firstSeenAt: string;
}

export interface SavedSearchFeedConfig {
  id: string;
  feedToken?: string;
  webhookUrl?: string;
  jsonFeedUrl?: string;
  rssFeedUrl?: string;
}

interface JobSignalFactor {
  key: string;
  label: string;
  impact: number;
  detail: string;
}

export interface JobSignalsBreakdown {
  jobId: string;
  ghostScore: number;
  riskTier: 'low' | 'moderate' | 'high';
  freshnessTier: 'hot' | 'fresh' | 'aging' | 'stale' | 'unknown';
  ageDays: number;
  lastSeenHours: number;
  hasSalary: boolean;
  isDirectAts: boolean;
  sourceCount: number;
  repostedCount: number;
  status: string;
  recommendation: string;
  factors: JobSignalFactor[];
}

export interface CompBenchmarkResult {
  roleCategory?: string;
  country?: string;
  seniority?: string;
  currency: string;
  sampleSize: number;
  min: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
  max: number;
  offeredAnnual?: number;
  offeredPercentile?: number;
}

interface SponsorshipFlag {
  code: string;
  label: string;
  sentiment: 'positive' | 'restrictive' | 'neutral';
  explanation: string;
}

export interface JobSponsorshipAnalysis {
  jobId: string;
  status: 'yes' | 'no' | 'unspecified';
  details?: string;
  summary: string;
  flags: SponsorshipFlag[];
  usCitizenRequired: boolean;
  clearanceRequired: boolean;
  visaSupport: boolean;
}

export interface ApplicationEventItem {
  id: string;
  applicationId: string;
  kind:
    | 'stage_change'
    | 'status_change'
    | 'note'
    | 'call'
    | 'reminder'
    | 'outreach'
    | 'email'
    | 'milestone'
    | 'kit_built';
  fromStatus?: string;
  toStatus?: string;
  note: string;
  dueAt?: string;
  completedAt?: string;
  createdAt: string;
}

export interface DueReminderItem {
  id: string;
  applicationId: string;
  note: string;
  dueAt?: string;
  createdAt: string;
  jobTitle: string;
  jobCompany: string;
  applicationStatus: string;
}

export interface StaleApplicationNudge {
  applicationId: string;
  jobTitle: string;
  jobCompany: string;
  status: string;
  daysInStage: number;
  stageSince: string;
  updatedAt: string;
  suggestedNote: string;
}

export interface JobOfferRecord {
  id: string;
  applicationId?: string;
  companyName: string;
  roleTitle: string;
  currency: string;
  baseSalary: number;
  annualBonusPct: number;
  signOnBonus: number;
  equityTotal: number;
  equityVestYears: number;
  benefitsAnnual: number;
  ptoDays: number;
  remote: boolean;
  location: string;
  status: 'pending' | 'negotiating' | 'accepted' | 'declined' | 'expired';
  notes: string;
  expiresAt?: string;
  createdAt: string;
  updatedAt: string;
  annualBonusAmount: number;
  annualEquity: number;
  year1TotalComp: number;
  recurringTotalComp: number;
  effectiveHourly: number;
}

export interface PrepChecklistItem {
  id: string;
  label: string;
  done: boolean;
}

export interface InterviewPrepNoteRecord {
  id: string;
  applicationId: string;
  jobCompany?: string;
  jobTitle?: string;
  roundName: string;
  roundType: string;
  scheduledAt?: string;
  interviewers: string;
  questionsAsked: string;
  notes: string;
  rating?: number;
  outcome: 'upcoming' | 'passed' | 'mixed' | 'failed';
  prepChecklist?: PrepChecklistItem[];
  thankYouSentAt?: string;
  recommendedProblemIds?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SkillGapReport {
  jobId: string;
  resumeId: string;
  readinessPct: number;
  verdict: string;
  confidence: string;
  matchedSkills: string[];
  missingSkills: string[];
  resumeOnlySkills: string[];
  recommendations: string[];
}

export interface CompanyWatchRecord {
  id: string;
  companyId: string;
  companyName?: string;
  companySlug?: string;
  companyLogoUrl?: string;
  roleCategories: string[];
  remoteOnly: boolean;
  keyword: string;
  active: boolean;
  activeJobs: number;
  lastNotifiedAt?: string;
  createdAt: string;
  /** The directory card (employer) the watched board belongs to; set when listed. */
  employerId?: string;
}

interface WeeklyFunnelPoint {
  weekStart: string;
  applied: number;
  interviewing: number;
  offers: number;
  rejected: number;
}

export interface SearchFunnelAnalytics {
  windowDays: number;
  totalTracked: number;
  savedCount: number;
  appliedCount: number;
  interviewCount: number;
  offerCount: number;
  rejectedCount: number;
  withdrawnCount: number;
  activeOffers: number;
  interviewRate: number;
  offerRate: number;
  weeklyActivity: WeeklyFunnelPoint[];
}

export interface CompanySuggestionRecord {
  id: string;
  companyName: string;
  careersUrl: string;
  detectedProvider: string;
  detectedToken: string;
  status: string;
  notes: string;
  promotedCompanyId?: string;
  discoverySummary?: string;
  liveJobCount?: number;
  createdAt: string;
  reviewedAt?: string;
}

export interface GlobalMarketTrends {
  windowDays: number;
  country?: string;
  totalRecentJobs: number;
  totalPriorJobs: number;
  velocityDeltaPct: number;
  remoteSharePct: number;
  salaryDisclosurePct: number;
  risingSkills: { skill: string; recentCount: number; priorCount: number; growthPct: number }[];
  topHubs: { country: string; activeJobs: number; remoteJobs: number; remoteShare: number }[];
}

// --- API functions ---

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

export async function listApplicationReminders(appId: string): Promise<ApplicationEventItem[]> {
  const res = await platformFetch<{ reminders: ApplicationEventItem[] }>(
    `/api/jobs/applications/${encodeURIComponent(appId)}/reminders`,
  );
  return res?.reminders ?? [];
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

export async function listInterviewPrepNotes(appId?: string): Promise<InterviewPrepNoteRecord[]> {
  const path = appId
    ? `/api/jobs/applications/${encodeURIComponent(appId)}/prep`
    : '/api/jobs/prep';
  const res = await platformFetch<{ notes: InterviewPrepNoteRecord[] }>(path);
  return res?.notes ?? [];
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

// --- Commercial Enhancements (#1-#11, #16, #18, #20) ---

export interface ReapplyConflict {
  targetId: string;
  company: string;
  title: string;
  priorApplicationId: string;
  priorTitle: string;
  priorStatus: string;
  priorAppliedAt: string;
  cooldownEndsAt: string;
  daysRemaining: number;
  matchKind: 'exact_job' | 'company_role' | 'canonical_url';
}

export function checkReapplyConflicts(body: {
  jobIds?: string[];
  applicationIds?: string[];
  company?: string;
  title?: string;
  url?: string;
}) {
  return platformFetchResult<{ cooldownDays: number; conflicts: ReapplyConflict[] }>(
    '/api/jobs/ai-apply/reapply-check',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
}

export interface ExtractedMailActions {
  threadId: string;
  applicationId?: string;
  detectedKind: 'interview_invite' | 'assessment_invite' | 'offer' | 'deadline' | '';
  suggestedAction: 'schedule_interview' | 'add_deadline_reminder' | 'log_offer' | '';
  roundType?: string;
  roundName?: string;
  meetingUrls: string[];
  dateHints: string[];
  compHints: string[];
  estimatedBase?: number;
  deadlineSummary?: string;
}

export async function getMailExtractedActions(
  threadId: string,
): Promise<ExtractedMailActions | null> {
  const res = await platformFetch<{ extracted: ExtractedMailActions }>(
    `/api/jobs/mail/threads/${encodeURIComponent(threadId)}/extracted-actions`,
  );
  return res?.extracted ?? null;
}

export function applyMailExtractedAction(
  threadId: string,
  body: {
    action: 'schedule_interview' | 'add_deadline_reminder' | 'log_offer';
    roundName?: string;
    roundType?: string;
    note?: string;
    dueDays?: number;
    baseSalary?: number;
  },
) {
  return platformFetchResult<{ created: string }>(
    `/api/jobs/mail/threads/${encodeURIComponent(threadId)}/apply-action`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
}

interface NetworkApplicationMatch {
  applicationId: string;
  title: string;
  company: string;
  status: string;
}

export interface NetworkContactOverview {
  id: string;
  companyId?: string;
  companyName: string;
  fullName: string;
  role: string;
  email: string;
  linkedinUrl: string;
  relationship: string;
  source?: string;
  leadStatus?: string;
  tags?: string[];
  notes: string;
  touchCount: number;
  lastTouchAt?: string;
  nextFollowUpAt?: string;
  daysSinceLastTouch?: number;
  matchingApplications: NetworkApplicationMatch[];
  needsOutreach: boolean;
  suggestedMessage: string;
}

export type NetworkFilter = 'all' | 'warm' | 'needs_outreach';

export interface NetworkOverviewQuery {
  limit?: number;
  offset?: number;
  /** Matches name, company, role or email. */
  q?: string;
  filter?: NetworkFilter;
}

/** One page of the ranked network, with counts over every contact. */
export interface NetworkOverviewPage {
  contacts: NetworkContactOverview[];
  /** Contacts matching the filter and search, across all pages. */
  total: number;
  limit: number;
  offset: number;
  /** Every contact, whatever the filter. */
  contactCount: number;
  /** Each company name on a contact, with how many contacts carry it. */
  companies: { name: string; contacts: number }[];
  warmReferralCount: number;
  needsOutreachCount: number;
  /** The server ranked only its first 10,000 contacts. */
  truncated?: boolean;
}

/** Throws when the read fails, so a page can tell "no contacts" from "did not load". */
export async function getNetworkOverview(
  query: NetworkOverviewQuery = {},
): Promise<NetworkOverviewPage> {
  const qs = new URLSearchParams();
  if (query.limit !== undefined) qs.set('limit', String(query.limit));
  if (query.offset) qs.set('offset', String(query.offset));
  if (query.q?.trim()) qs.set('q', query.q.trim());
  if (query.filter && query.filter !== 'all') qs.set('filter', query.filter);
  const suffix = qs.size ? `?${qs}` : '';
  const res = await platformFetch<Partial<NetworkOverviewPage>>(
    `/api/jobs/network/overview${suffix}`,
  );
  if (!res) throw new Error('Your network did not load.');
  const contacts = res.contacts ?? [];
  return {
    contacts,
    total: res.total ?? contacts.length,
    limit: res.limit ?? contacts.length,
    offset: res.offset ?? query.offset ?? 0,
    contactCount: res.contactCount ?? res.total ?? contacts.length,
    companies: res.companies ?? [],
    warmReferralCount: res.warmReferralCount ?? 0,
    needsOutreachCount: res.needsOutreachCount ?? 0,
    ...(res.truncated ? { truncated: true } : {}),
  };
}

export function quickContactOutreach(
  contactId: string,
  body: {
    applicationId?: string;
    channel?: 'email' | 'linkedin' | 'call' | 'meeting' | 'other';
    summary: string;
    followUpDays?: number;
  },
) {
  return platformFetchResult<{ touch: { id: number } }>(
    `/api/jobs/contacts/${encodeURIComponent(contactId)}/quick-outreach`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
}

/** The application's offer, or null when it has none; throws when it could not be read. */
export async function getApplicationOffer(appId: string): Promise<JobOfferRecord | null> {
  const res = await platformFetchResult<{ offer: JobOfferRecord | null }>(
    `/api/jobs/applications/${encodeURIComponent(appId)}/offer`,
  );
  if (!res.ok) throw new ApiRequestError(res.error, res.status);
  return res.data?.offer ?? null;
}

interface NegotiationScript {
  id: string;
  title: string;
  subject: string;
  body: string;
}

export interface NegotiationPlan {
  offerAnnualBase: number;
  offerYear1Total: number;
  offerRecurringTotal: number;
  marketP50?: number;
  marketP75?: number;
  marketP90?: number;
  offeredPercentile?: number;
  conservativeCounter: number;
  recommendedCounter: number;
  stretchCounter: number;
  suggestedSignOnBridge: number;
  rationale: string[];
  scripts: NegotiationScript[];
}

export function buildNegotiationPlan(body: {
  companyName: string;
  roleTitle: string;
  roleCategory?: string;
  country?: string;
  seniority?: string;
  currency?: string;
  baseSalary: number;
  annualBonusPct?: number;
  signOnBonus?: number;
  equityTotal?: number;
  equityVestYears?: number;
  benefitsAnnual?: number;
  ptoDays?: number;
  competingOfferAnnual?: number;
  targetAnnual?: number;
}) {
  return platformFetchResult<{ plan: NegotiationPlan }>('/api/jobs/offers/negotiation-plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export interface ATSProviderHealth {
  atsProvider: string;
  label: string;
  totalRuns: number;
  submittedRuns: number;
  failedRuns: number;
  needsUserRuns: number;
  successRate: number;
  avgSeconds?: number;
  activeCooldownSites: number;
}

export interface SiteCooldownHealth {
  siteKey: string;
  atsProvider: string;
  strikes: number;
  lastReason?: string;
  cooldownUntil?: string;
}

export async function getAIApplyATSHealth(): Promise<{
  providers: ATSProviderHealth[];
  cooldowns: SiteCooldownHealth[];
}> {
  const res = await platformFetch<{
    providers: ATSProviderHealth[];
    cooldowns: SiteCooldownHealth[];
  }>('/api/jobs/ai-apply/ats-health');
  return res ?? { providers: [], cooldowns: [] };
}

export function autofixAIApplyPreflight(body: { applicationIds: string[] }) {
  return platformFetchResult<{
    assignedCount: number;
    assigned: { applicationId: string; resumeId: string; resumeTitle: string; score: number }[];
    cooldownBlocked: ReapplyConflict[];
    stillMissing: string[];
  }>('/api/jobs/ai-apply/preflight/autofix', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export interface AnswerAuditIssue {
  kind: 'conflict' | 'stale' | 'unfinished';
  bucket: string;
  severity: 'warning' | 'info';
  summary: string;
  answerIds: string[];
  prompts: string[];
  values: string[];
}

export interface AnswerAuditReport {
  totalAnswers: number;
  issueCount: number;
  healthScore: number;
  issues: AnswerAuditIssue[];
}

export async function auditSavedAnswers(): Promise<AnswerAuditReport | null> {
  const res = await platformFetch<{ audit: AnswerAuditReport }>('/api/jobs/answers/audit');
  return res?.audit ?? null;
}

export interface WebhookTestResult {
  delivered: boolean;
  previewOnly?: boolean;
  statusCode?: number;
  format: string;
  matchCount: number;
  error?: string;
  payload: unknown;
}

export function testSavedSearchWebhook(
  searchId: string,
  body: { webhookUrl?: string; format?: 'slack' | 'discord' | 'json'; dryRun?: boolean },
) {
  return platformFetchResult<WebhookTestResult>(
    `/api/jobs/saved-searches/${encodeURIComponent(searchId)}/test-webhook`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
}

export interface WeeklyCareerReport {
  periodDays: number;
  windowStart: string;
  windowEnd: string;
  generatedAt: string;
  pipeline: {
    saved: number;
    applied: number;
    interviewing: number;
    offers: number;
    rejected: number;
    appliedInWindow: number;
    movedInWindow: number;
  };
  aiApply: {
    submitted: number;
    needsUser: number;
    failed: number;
    queuedOrActive: number;
  };
  inbox: {
    inboundReplies: number;
    outboundSent: number;
    interviewSignals: number;
  };
  interviews: {
    upcomingCount: number;
    completedCount: number;
    resumesCount: number;
  };
  learning: {
    studyEventsCount: number;
    activeStudyDays: number;
    problemsSolvedWindow: number;
    totalSolved: number;
    openMistakes: number;
  };
  channels: { channel: string; count: number }[];
  actionItems: string[];
}

export async function getWeeklyCareerReport(days = 7): Promise<WeeklyCareerReport | null> {
  return platformFetch<WeeklyCareerReport>(`/api/jobs/reports/weekly?days=${days}`);
}

export function weeklyCareerReportExportPath(days = 7, format: 'csv' | 'markdown' = 'markdown') {
  return `/api/jobs/reports/weekly?days=${days}&format=${format}`;
}

interface RecommendedPracticeItem {
  problemId: string;
  title: string;
  category: string;
  path: string;
}

export interface InterviewLoopApp {
  applicationId: string;
  jobId?: string;
  company: string;
  roleTitle: string;
  status: string;
  stageEnteredAt?: string;
  notes: InterviewPrepNoteRecord[];
  checklistDone: number;
  checklistTotal: number;
  thankYouPendingCount: number;
  nextRoundAt?: string;
  recommendedProblems: RecommendedPracticeItem[];
  readinessSummary: string;
}

/** Interview loops with their rounds; null when the read failed (not "none"). */
export async function listInterviewLoops(): Promise<InterviewLoopApp[] | null> {
  const res = await platformFetch<{ loops: InterviewLoopApp[] }>('/api/jobs/interviews/loops');
  return res ? (res.loops ?? []) : null;
}

export interface CareerLaunchpadResponse {
  marketSnapshot: {
    matchingJobs: number;
    sampleSize: number;
    medianSalary?: number;
    salaryCurrency: string;
    topMarketSkills: { skill: string; jobCount: number; haveSkill: boolean }[];
    missingSkills: string[];
    hasPrimaryResume: boolean;
    resumeId?: string;
  };
  studyPlan: {
    trackKey: string;
    title: string;
    weeklyStudyGoalDays: number;
    topics: string[];
    problems: RecommendedPracticeItem[];
  };
  nextSteps: string[];
}

export function submitCareerLaunchpad(body: {
  targetRoles: string[];
  targetTrack?: string;
  experienceLevel?: string;
  workMode?: 'remote' | 'hybrid' | 'onsite' | 'any';
  country?: string;
  minSalary?: number;
  skills?: string[];
  weeklyStudyGoal?: number;
  dailyApplyGoal?: number;
  resumeId?: string;
}) {
  return platformFetchResult<CareerLaunchpadResponse>('/api/jobs/launchpad', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function createJobPrepPlan(body: { title: string; itemIds: string[] }) {
  return platformFetchResult<{ id: string; title: string }>('/api/prep-plans', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}
