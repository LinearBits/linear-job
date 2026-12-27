import { platformFetch, platformFetchResult } from '@jobs/platform/api/platformClient';
import type {
  ApplicationEventItem,
  CountryFacetItem,
  DueReminderItem,
  InterviewPrepNoteRecord,
  JobOfferRecord,
  SearchFunnelAnalytics,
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
  weeklyCareerReportExportPath,
} from './featuresNetworkReportsApi';
export type {
  ATSProviderHealth,
  AnswerAuditIssue,
  AnswerAuditReport,
  ApplicationEventItem,
  CareerLaunchpadResponse,
  CompBenchmarkResult,
  CountryFacetItem,
  DueReminderItem,
  ExtractedMailActions,
  InterviewLoopApp,
  InterviewPrepNoteRecord,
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
  SearchFunnelAnalytics,
  SiteCooldownHealth,
  StaleApplicationNudge,
  WeeklyCareerReport,
} from './featuresTypes';

export async function listCountryFacets(status = 'active'): Promise<CountryFacetItem[]> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : '';
  const res = await platformFetch<{ countries: CountryFacetItem[] }>(
    `/api/jobs/facets/countries${qs}`,
  );
  return res?.countries ?? [];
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
    scheduledAt?: string | null;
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

export async function getAnalyticsFunnel(days = 60): Promise<SearchFunnelAnalytics | null> {
  const res = await platformFetch<{ funnel: SearchFunnelAnalytics }>(
    `/api/jobs/analytics/funnel?days=${days}`,
  );
  return res?.funnel ?? null;
}
