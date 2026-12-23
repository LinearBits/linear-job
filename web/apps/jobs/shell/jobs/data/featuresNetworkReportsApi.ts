import {
  ApiRequestError,
  platformFetch,
  platformFetchResult,
} from '@jobs/platform/api/platformClient';
import type {
  ATSProviderHealth,
  AnswerAuditReport,
  CareerLaunchpadResponse,
  ExtractedMailActions,
  InterviewLoopApp,
  JobOfferRecord,
  NegotiationPlan,
  NetworkOverviewPage,
  NetworkOverviewQuery,
  ReapplyConflict,
  SiteCooldownHealth,
  WebhookTestResult,
  WeeklyCareerReport,
} from './featuresTypes';

// --- Commercial Enhancements (#1-#11, #16, #18, #20) ---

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

export async function auditSavedAnswers(): Promise<AnswerAuditReport | null> {
  const res = await platformFetch<{ audit: AnswerAuditReport }>('/api/jobs/answers/audit');
  return res?.audit ?? null;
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

export async function getWeeklyCareerReport(days = 7): Promise<WeeklyCareerReport | null> {
  return platformFetch<WeeklyCareerReport>(`/api/jobs/reports/weekly?days=${days}`);
}

export function weeklyCareerReportExportPath(days = 7, format: 'csv' | 'markdown' = 'markdown') {
  return `/api/jobs/reports/weekly?days=${days}&format=${format}`;
}

/** Interview loops with their rounds; null when the read failed (not "none"). */
export async function listInterviewLoops(): Promise<InterviewLoopApp[] | null> {
  const res = await platformFetch<{ loops: InterviewLoopApp[] }>('/api/jobs/interviews/loops');
  return res ? (res.loops ?? []) : null;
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
