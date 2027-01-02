import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import {
  AUTO_THRESHOLD_DEFAULT,
  REVIEW_QUEUE_CAP_DEFAULT,
  type AIApplyActivePage,
  type AIApplyActivity,
  type AIApplyConsent,
  type AIApplyHistoryPage,
  type AIApplyHoldReason,
  type AIApplyIdentity,
  type AIApplyOpenApplication,
  type AIApplyOverview,
  type AIApplyPacing,
  type AIApplyReadiness,
  type AIApplyReadinessItem,
  type AIApplyRun,
  type AIApplyRunAnswer,
  type AIApplyRunAnswers,
  type AIApplyRunOrigin,
  type AIApplyRunStatus,
  type AIApplyScreenshot,
  type AIApplySearchFilter,
  type AIApplySettings,
  type AIApplySettingsPatch,
  type AIApplySkip,
  type EmailApplyReview,
  type EmailApplyReviewPage,
  type ReviewedAnswer,
  type SiteAccount,
} from './aiApplyApiTypes';

export { AUTO_THRESHOLD_DEFAULT, REVIEW_QUEUE_CAP_DEFAULT };
export type {
  AIApplyActivePage,
  AIApplyActivity,
  AIApplyConsent,
  AIApplyHistoryPage,
  AIApplyHoldReason,
  AIApplyIdentity,
  AIApplyOpenApplication,
  AIApplyOverview,
  AIApplyPacing,
  AIApplyReadiness,
  AIApplyReadinessItem,
  AIApplyRun,
  AIApplyRunAnswer,
  AIApplyRunAnswers,
  AIApplyRunOrigin,
  AIApplyRunStatus,
  AIApplyScreenshot,
  AIApplySearchFilter,
  AIApplySettings,
  AIApplySettingsPatch,
  AIApplySkip,
  EmailApplyReview,
  EmailApplyReviewPage,
  ReviewedAnswer,
  SiteAccount,
};

const BASE = '/api/jobs/ai-apply';

export async function getAIApplyOverview(signal?: AbortSignal): Promise<AIApplyOverview> {
  return apiRequestOrThrow<AIApplyOverview>(BASE, signal ? { signal } : {});
}

export async function getAIApplyRun(id: string, signal: AbortSignal): Promise<AIApplyRun> {
  return apiRequestOrThrow<AIApplyRun>(`${BASE}/runs/${encodeURIComponent(id)}`, { signal });
}

export async function getAIApplyActivity(signal?: AbortSignal): Promise<AIApplyActivity> {
  return apiRequestOrThrow<AIApplyActivity>(`${BASE}/activity`, signal ? { signal } : {});
}

/**
 * The open queue up to `limit`. With `updatedSince` (a cursor from an earlier
 * read) only the runs changed since then come back; a refused cursor throws.
 */
export async function getAIApplyActive(
  limit: number,
  updatedSince?: string,
): Promise<AIApplyActivePage> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (updatedSince) params.set('updatedSince', updatedSince);
  return apiRequestOrThrow<AIApplyActivePage>(`${BASE}/active?${params}`);
}

export async function getEmailApplyReviews(
  before?: {
    at: string;
    id: string;
  },
  limit?: number,
): Promise<EmailApplyReviewPage> {
  const params = new URLSearchParams();
  if (before) {
    params.set('beforeAt', before.at);
    params.set('beforeId', before.id);
  }
  if (limit !== undefined) params.set('limit', String(limit));
  return apiRequestOrThrow<EmailApplyReviewPage>(
    `/api/jobs/email-apply-operations/review${params.size ? `?${params}` : ''}`,
  );
}

export async function resolveEmailApplyReview(
  id: string,
  resolution: 'confirmed_sent' | 'confirmed_not_sent',
  note: string,
): Promise<void> {
  await apiRequestOrThrow(`/api/jobs/email-apply-operations/${encodeURIComponent(id)}/resolve`, {
    method: 'POST',
    body: JSON.stringify({ resolution, note }),
  });
}

export async function getAIApplyOpenApplications(): Promise<AIApplyOpenApplication[]> {
  const page = await apiRequestOrThrow<{ applications: AIApplyOpenApplication[] }>(
    `${BASE}/active-applications`,
  );
  return page.applications;
}

export async function getAIApplyHistory(before?: {
  at: string;
  id: string;
}): Promise<AIApplyHistoryPage> {
  const params = before
    ? `?beforeAt=${encodeURIComponent(before.at)}&beforeId=${encodeURIComponent(before.id)}`
    : '';
  return apiRequestOrThrow<AIApplyHistoryPage>(`${BASE}/history${params}`);
}

export async function searchAIApplyRuns(
  filter: AIApplySearchFilter,
  signal?: AbortSignal,
): Promise<AIApplyHistoryPage> {
  const params = new URLSearchParams();
  if (filter.query?.trim()) params.set('q', filter.query.trim());
  if (filter.status) params.set('status', filter.status);
  if (filter.origin) params.set('origin', filter.origin);
  if (filter.limit) params.set('limit', String(filter.limit));
  if (filter.cursor) {
    params.set('cursorAt', filter.cursor.at);
    params.set('cursorId', filter.cursor.id);
  }
  if (filter.oldestFirst) params.set('order', 'oldest');
  return apiRequestOrThrow<AIApplyHistoryPage>(
    `${BASE}/search?${params}`,
    signal ? { signal } : {},
  );
}

export async function saveAIApplySettings(patch: AIApplySettingsPatch): Promise<AIApplySettings> {
  const out = await apiRequestOrThrow<{ settings: AIApplySettings }>(`${BASE}/settings`, {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
  return out.settings;
}

/** What a run proposed on the employer's form, plus its résumé and cover letter. */
export async function getAIApplyRunAnswers(
  runId: string,
  signal?: AbortSignal,
): Promise<AIApplyRunAnswers> {
  const out = await apiRequestOrThrow<AIApplyRunAnswers>(
    `${BASE}/runs/${encodeURIComponent(runId)}/answers`,
    signal ? { signal } : {},
  );
  return out.documents
    ? { answers: out.answers ?? [], documents: out.documents }
    : { answers: out.answers ?? [] };
}

/**
 * Marks every proposed answer correct (no key), or one answer correct or
 * corrected (key, optional answer). Confirmed answers are saved to the answer
 * library for later forms.
 */
export async function reviewAIApplyRunAnswers(
  runId: string,
  input: { key?: string; answer?: string } = {},
): Promise<{ answers: AIApplyRunAnswer[]; savedToLibrary: number }> {
  const out = await apiRequestOrThrow<{ answers: AIApplyRunAnswer[]; savedToLibrary: number }>(
    `${BASE}/runs/${encodeURIComponent(runId)}/answers/review`,
    { method: 'POST', body: JSON.stringify(input) },
  );
  return { answers: out.answers ?? [], savedToLibrary: out.savedToLibrary ?? 0 };
}

/** Updates the application username or clears a legacy password. */
export async function updateAIApplyCredentials(input: {
  username?: string;
  clearPassword?: boolean;
}): Promise<AIApplyIdentity> {
  const out = await apiRequestOrThrow<{ identity: AIApplyIdentity }>(`${BASE}/credentials`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
  return out.identity;
}

/** Reveals the candidate's saved shared employer-portal password. */
export async function revealAIApplyDefaultPassword(): Promise<string> {
  const out = await apiRequestOrThrow<{ password: string }>(`${BASE}/credentials/password`);
  return out.password;
}

/** Pre-saves or overrides credentials for a specific employer portal. */
export async function createSiteAccount(input: {
  loginUrl?: string;
  siteKey?: string;
  siteLabel?: string;
  username: string;
  loginEmail?: string;
  password: string;
}): Promise<SiteAccount> {
  const out = await apiRequestOrThrow<{ account: SiteAccount }>(`${BASE}/accounts`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return out.account;
}

/** The password AI Apply created for one employer site. */
export async function revealSiteAccountPassword(id: string): Promise<string> {
  const out = await apiRequestOrThrow<{ password: string }>(
    `${BASE}/accounts/${encodeURIComponent(id)}/password`,
  );
  return out.password;
}

export async function updateSiteAccount(
  id: string,
  patch: { password?: string; username?: string; siteLabel?: string; loginUrl?: string },
): Promise<SiteAccount> {
  const out = await apiRequestOrThrow<{ account: SiteAccount }>(
    `${BASE}/accounts/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
  );
  return out.account;
}

export async function updateSiteAccountPassword(
  id: string,
  password: string,
): Promise<SiteAccount> {
  return updateSiteAccount(id, { password });
}

export async function deleteSiteAccount(id: string): Promise<void> {
  await apiRequestOrThrow<null>(`${BASE}/accounts/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export interface AIApplyQueueResult {
  queued: AIApplyRun[];
  canceled?: boolean;
  newlyQueued?: number;
  newlyQueuedIds?: string[];
  skipped: AIApplySkip[];
}

/** Queues jobs (by job id) and/or tracked applications for AI Apply. */
export async function queueAIApply(input: {
  jobIds?: string[];
  applicationIds?: string[];
  origin?: 'manual' | 'auto' | 'hybrid';
  resumeId?: string;
  resumeVariantId?: string;
  forceReapply?: boolean;
  /** The candidate checked that an earlier run did not submit these. */
  confirmNotSubmitted?: boolean;
}): Promise<AIApplyQueueResult> {
  const preview = await getAIApplyPreflight(input.jobIds, input.applicationIds, {
    ...(input.resumeId ? { resumeId: input.resumeId } : {}),
    ...(input.resumeVariantId ? { resumeVariantId: input.resumeVariantId } : {}),
  });
  const targets = preview.targetSummary?.targets ?? [];
  if (!targets.length) {
    throw new Error('No application destination is available. Check the saved job link.');
  }
  const details = preview.checks
    .filter((check) => check.id === 'profile-resume' || check.id === 'answer-library')
    .map((check) => check.detail);
  const approved = await requestConfirm({
    title: 'Approve AI Apply',
    body: [
      ...targets.map((target) => `${target.title} · ${target.company} · ${target.destination}`),
      ...details,
      `${preview.creditsBalance ?? 0} credits available · ${preview.creditsReserved ?? 0} held`,
      'AI Apply may submit these applications using your selected résumé and saved answers. It pauses for new answers, signatures and declarations.',
    ].join('\n\n'),
    confirmLabel: 'Approve and queue',
    tone: 'primary',
  });
  if (!approved) {
    return { queued: [], skipped: [], canceled: true };
  }
  return apiRequestOrThrow<AIApplyQueueResult>(`${BASE}/runs`, {
    method: 'POST',
    body: JSON.stringify({
      jobIds: input.jobIds ?? [],
      applicationIds: input.applicationIds ?? [],
      ...(input.origin ? { origin: input.origin } : {}),
      ...(input.resumeId ? { resumeId: input.resumeId } : {}),
      ...(input.resumeVariantId ? { resumeVariantId: input.resumeVariantId } : {}),
      ...(input.forceReapply ? { forceReapply: true } : {}),
      ...(input.confirmNotSubmitted ? { confirmNotSubmitted: true } : {}),
    }),
  });
}

export interface ResumeRecommendation {
  resumeId: string;
  title: string;
  roleId?: string;
  roleName?: string;
  score: number;
  verdict: string;
  matchedSkills: string[];
  missingSkills: string[];
  isActive: boolean;
  roleMatched: boolean;
}

export interface ResumeRecommendResponse {
  recommendedResumeId?: string;
  recommendedRoleName?: string;
  recommendations: ResumeRecommendation[];
}

/** Ranks all of the candidate's résumé versions against a target posting. */
export async function recommendResumes(input: {
  jobId?: string;
  title?: string;
  company?: string;
  description?: string;
  skills?: string[];
}): Promise<ResumeRecommendResponse> {
  return apiRequestOrThrow<ResumeRecommendResponse>('/api/jobs/resumes/recommend', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export interface ApplicationPortalInfo {
  siteKey: string;
  siteLabel: string;
  portalUrl: string;
  atsProvider: string;
  portalAccount: SiteAccount | null;
  defaultCredentials: {
    email: string;
    username: string;
    hasCustomPassword: boolean;
    sharedPasswordWeak?: boolean;
    secretsReady: boolean;
  };
}

/** Resolves the employer portal login card for a tracked application. */
export async function getApplicationPortal(applicationId: string): Promise<ApplicationPortalInfo> {
  return apiRequestOrThrow<ApplicationPortalInfo>(
    `/api/jobs/applications/${encodeURIComponent(applicationId)}/portal`,
  );
}

export interface AcceptOfferResponse {
  application: unknown;
  acceptedAt: string;
  aiApplyPaused: boolean;
  canceledRuns: number;
  withdrawnCount: number;
  withdrawnIds: string[];
}

/** Marks an application accepted (hired), optionally pausing AI Apply & withdrawing other open roles. */
export async function acceptApplicationOffer(
  applicationId: string,
  input: {
    acceptedAt?: string;
    pauseAIApply?: boolean;
    withdrawOtherOpen?: boolean;
    notes?: string;
  },
): Promise<AcceptOfferResponse> {
  return apiRequestOrThrow<AcceptOfferResponse>(
    `/api/jobs/applications/${encodeURIComponent(applicationId)}/accept-offer`,
    { method: 'POST', body: JSON.stringify(input) },
  );
}

export interface ResumeApplicationStat {
  resumeId: string;
  total: number;
  saved: number;
  applied: number;
  interviewing: number;
  offer: number;
  accepted: number;
  rejected: number;
  withdrawn: number;
  noResponse: number;
  submitted: number;
  responseRate: number;
  interviewRate: number;
}

/** Returns conversion metrics grouped by résumé version across the entire pipeline. */
export async function getResumeApplicationStats(): Promise<ResumeApplicationStat[]> {
  const out = await apiRequestOrThrow<{ stats: ResumeApplicationStat[] }>(
    '/api/jobs/applications/resume-stats',
  );
  return out.stats ?? [];
}

async function runAction(
  id: string,
  action: 'cancel' | 'retry' | 'complete',
  body?: { confirmNotSubmitted: boolean },
): Promise<AIApplyRun> {
  const out = await apiRequestOrThrow<{ run: AIApplyRun }>(
    `${BASE}/runs/${encodeURIComponent(id)}/${action}`,
    { method: 'POST', ...(body ? { body: JSON.stringify(body) } : {}) },
  );
  return out.run;
}

export const cancelAIApplyRun = (id: string) => runAction(id, 'cancel');
export const retryAIApplyRun = (id: string, confirmNotSubmitted = false) =>
  runAction(id, 'retry', { confirmNotSubmitted });
/** The candidate finished a run AI Apply handed back to them. */
export const completeAIApplyRun = (id: string) => runAction(id, 'complete');

export interface AIApplyAutopickResult {
  matched: number;
  queued: number;
  sentByEmail?: number;
  alreadyOpen?: number;
  creditLimited?: boolean;
}

/** Scores open jobs now and queues the best matches. */
export async function autopickAIApply(): Promise<AIApplyAutopickResult> {
  return apiRequestOrThrow<AIApplyAutopickResult>(`${BASE}/autopick`, {
    method: 'POST',
  });
}

export { canceledReason, needsUserReason } from './aiApplyReasonCopy';

// ------------------------------------------------------------- 20-Feature Pipeline Enhancements

interface PreflightCheck {
  id: string;
  category: string;
  label: string;
  passed: boolean;
  detail: string;
  severity: 'blocker' | 'warning' | 'info';
}

interface PreflightTargetSummary {
  targets?: { title: string; company: string; destination: string }[];
  /** Every distinct queued target. */
  total: number;
  /** How many of them the channel and provider breakdown looked at. */
  inspected?: number;
  browserCount: number;
  emailCount: number;
  missingApplyUrlCount: number;
  providers: string[];
}

export interface PreflightResponse {
  ready: boolean;
  score: number;
  targetJobs: number;
  checks: PreflightCheck[];
  warnings: string[];
  blockers: string[];
  atsCompatibility: Record<string, number>;
  estimatedMinutes: number;
  targetSummary?: PreflightTargetSummary;
  unansweredQuestionsCount?: number;
  creditsBalance?: number;
  creditsReserved?: number;
  runnerConnected?: boolean;
}

interface SimulatedAnswer {
  question: string;
  answer: string;
  source: 'profile' | 'saved' | 'ai' | 'template' | 'none';
  confidence: number;
  autoFill: boolean;
}

export interface SimulateResponse {
  jobId: string;
  applicationId?: string;
  roleTitle: string;
  company: string;
  channel?: string;
  atsProvider: string;
  atsCompatibility: number;
  matchBefore?: number;
  matchAfter?: number;
  matchedSkills?: string[];
  missingSkills?: string[];
  contactMapping: Record<string, string>;
  simulatedAnswers: SimulatedAnswer[];
  tailoredResume: string;
  coverLetterDraft: string;
  predictedStages: string[];
  estimatedDuration: string;
  confidenceScore: number;
  /** AI drafts were asked for but no AI is available right now. */
  aiUnavailable?: boolean;
}

export interface SubmissionProofResponse {
  runId: string;
  applicationId: string;
  profileId: string;
  roleTitle: string;
  company: string;
  channel?: string;
  atsProvider: string;
  confirmationCode: string;
  confirmationUrl?: string;
  confirmationSnippet?: string;
  submittedAt?: string;
  capturedAt?: string;
  attempts: number;
  stepCount?: number;
  answeredCount?: number;
  /** True only when the employer's side confirmed the submission (evidence employer_confirmation). */
  verified?: boolean;
  evidence?: 'employer_confirmation' | 'email_sent' | 'self_reported' | 'none';
  proofHash: string;
  verificationToken: string;
  auditDigest: string;
}

/** Pre-flights target jobs to check applicant profile, documents, and ATS readiness. */
export async function getAIApplyPreflight(
  jobIds: string[] = [],
  applicationIds: string[] = [],
  selection?: { resumeId?: string; resumeVariantId?: string },
): Promise<PreflightResponse> {
  return apiRequestOrThrow<PreflightResponse>(`${BASE}/preflight`, {
    method: 'POST',
    body: JSON.stringify({ jobIds, applicationIds, ...selection }),
  });
}

/** Performs a zero-credit dry-run simulation of a job application. */
export async function simulateAIApply(
  jobId: string,
  applicationId?: string,
  options?: { useAi?: boolean; resumeId?: string },
): Promise<SimulateResponse> {
  return apiRequestOrThrow<SimulateResponse>(`${BASE}/simulate`, {
    method: 'POST',
    body: JSON.stringify({
      jobId,
      ...(applicationId ? { applicationId } : {}),
      ...(options?.useAi ? { useAi: true } : {}),
      ...(options?.resumeId ? { resumeId: options.resumeId } : {}),
    }),
  });
}

/** Retrieves the submission proof (a SHA-256 digest of the record) for a completed run. */
export async function getAIApplySubmissionProof(runId: string): Promise<SubmissionProofResponse> {
  return apiRequestOrThrow<SubmissionProofResponse>(
    `${BASE}/runs/${encodeURIComponent(runId)}/proof`,
  );
}
