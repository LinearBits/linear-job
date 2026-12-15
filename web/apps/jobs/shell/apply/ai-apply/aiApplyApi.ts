import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';
import type { ReapplyConflict } from '@jobs/shell/jobs/data/featuresApi';

/** AI Apply: the agent that submits applications on employer sites. */

type AIApplyMode = 'manual' | 'auto' | 'hybrid';

/** Who picked a run's job (jobtrace_ai_apply_runs.origin, migration 395). */
export type AIApplyRunOrigin = 'manual' | 'auto' | 'hybrid';

export type AIApplyRunStatus =
  'queued' | 'running' | 'needs_user' | 'submitted' | 'failed' | 'canceled';

export interface AIApplySettings {
  enabled: boolean;
  mode: AIApplyMode;
  acceptRequiredConsents: boolean;
  /** Hybrid mode sends matches at or above this fit score without review (45-95). */
  autoThreshold?: number;
  /** The most matched jobs that may wait for review at once (5-100). */
  reviewQueueCap?: number;
  /** Tailor the résumé and draft a cover letter for every application. */
  autoTailor?: boolean;
  /** Personal ceiling on applications started per day; 0 = the mode's platform limit. */
  dailyLimit?: number;
  /** Minimum days before AI Apply re-applies to the same company/role (0 = off). */
  reapplyCooldownDays?: number;
}

/** Platform pacing limits for one run origin (server `ai_apply_pacing.go`). */
interface AIApplyModeLimits {
  mode: AIApplyRunOrigin;
  dailyMax: number;
  hourlyMax: number;
  perSiteDailyMax: number;
  minGapSeconds: number;
  queueMax: number;
}

/** Why a queued run is waiting; the server stores a code, the UI words it. */
export type AIApplyHoldReason =
  | 'personal_daily'
  | 'mode_paused'
  | 'daily'
  | 'hourly'
  | 'gap'
  | 'site_daily'
  | 'site_busy'
  | 'provider_busy'
  | 'site_pacing'
  | 'site_cooldown';

export interface AIApplyPacing {
  mode: AIApplyRunOrigin;
  limits: AIApplyModeLimits;
  /** Effective daily limit for the current mode (personal limit applied). */
  dailyLimit: number;
  personalDaily?: number;
  maxDailyLimit: number;
  usedToday: number;
  usedThisHour: number;
  usedTodayTotal: number;
  nextStartAt?: string;
  nextHold?: AIApplyHoldReason;
}

export const AUTO_THRESHOLD_DEFAULT = 75;
export const REVIEW_QUEUE_CAP_DEFAULT = 15;

/** One form answer AI Apply proposed during a run. */
export interface AIApplyRunAnswer {
  key: string;
  label: string;
  fieldType: string;
  options: string[];
  required: boolean;
  answer: string;
  source: 'library' | 'profile' | 'ai' | 'template' | 'none';
  review: '' | 'correct' | 'corrected';
  correctedAnswer?: string;
  updatedAt: string;
}

interface AIApplyRunDocuments {
  tailored: boolean;
  /** False when no résumé file resolves for the run (nothing is attached). */
  resumeAttached?: boolean;
  resumeFilename?: string;
  /** Which pick the runner used: the kit's variant, the application's résumé, or the latest one. */
  resumeSource?: 'variant' | 'application' | 'latest';
  resumeId?: string;
  resumeVariantId?: string;
  coverLetter?: { id: string; title: string; body: string };
}

export interface AIApplyRunAnswers {
  answers: AIApplyRunAnswer[];
  documents?: AIApplyRunDocuments;
}

export interface AIApplyIdentity {
  /** The candidate's apply-inbox address every application goes out from. */
  email: string;
  /** Typed where an employer's sign-up form asks for a username too. */
  username: string;
  inboxStatus: 'active' | 'degraded' | 'unavailable' | string;
  /** Where replies to the apply address are forwarded. */
  forwardsTo?: string;
  secretsReady: boolean;
  /** True when the candidate has configured a shared employer-portal password. */
  hasCustomPassword?: boolean;
  passwordSetAt?: string;
}

interface AIApplyStep {
  at: string;
  step: string;
  detail?: string;
  url?: string;
  providers?: string[];
}

export interface AIApplyRun {
  id: string;
  applicationId: string;
  applicationStatus?: string;
  jobId?: string;
  origin: 'manual' | 'auto' | 'hybrid';
  channel: 'browser' | 'email';
  status: AIApplyRunStatus;
  applyUrl: string;
  atsProvider: string;
  siteKey: string;
  attempts: number;
  totalAttempts: number;
  reason?: string;
  confirmation?: string;
  confirmationUrl?: string;
  confirmationSnippet?: string;
  proofHash?: string;
  proofSignature?: string;
  proofCapturedAt?: string;
  steps: AIApplyStep[];
  creditCharged: boolean;
  jobTitle: string;
  jobCompany: string;
  leaseExpiresAt?: string;
  /** Set on queued runs that pacing is holding back. */
  holdReason?: AIApplyHoldReason;
  holdUntil?: string;
  queuedAt: string;
  startedAt?: string;
  finishedAt?: string;
  updatedAt: string;
}

export interface SiteAccount {
  id: string;
  siteKey: string;
  siteLabel: string;
  loginUrl: string;
  username: string;
  loginEmail?: string;
  status: 'created' | 'verified' | 'failed';
  createdBy: 'ai' | 'user';
  lastUsedAt?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface AIApplyOverview {
  settings: AIApplySettings;
  identity: AIApplyIdentity;
  runner: { connected: boolean; lastSeenAt?: string };
  counts: Partial<Record<AIApplyRunStatus, number>>;
  runs: AIApplyRun[];
  accounts: SiteAccount[];
  credits: { balance: number | null; monthly: number };
  entitled: boolean;
  accountSites: string[];
  /** Today's usage against the pacing limits; null when the server has none. */
  pacing?: AIApplyPacing | null;
  /**
   * Whether AI can draft answers right now (your own provider, or LinearBits AI
   * on your plan). Without it runs use saved answers and pause on the rest.
   */
  aiAvailable?: boolean;
}

export type AIApplyActivity = Pick<AIApplyOverview, 'runs' | 'counts'>;

export interface AIApplyHistoryPage {
  runs: AIApplyRun[];
  hasMore: boolean;
}

export interface AIApplySearchFilter {
  query?: string;
  status?: AIApplyRunStatus;
  origin?: AIApplyRunOrigin;
  limit?: number;
  cursor?: { at: string; id: string };
  oldestFirst?: boolean;
}

export interface AIApplyActivePage {
  runs: AIApplyRun[];
  /** Server clock at the read; pass it back as `updatedSince` for changes only. */
  cursor?: string;
  /** Open (queued, running, needs-you) runs on the account. */
  activeTotal?: number;
  /** True when `runs` holds only runs changed since the cursor, finished ones included. */
  incremental?: boolean;
}

export interface EmailApplyReview {
  id: string;
  applicationId: string;
  jobTitle: string;
  jobCompany: string;
  toAddress: string;
  kind: 'content' | 'delivery';
  createdAt: string;
}

export interface EmailApplyReviewPage {
  reviews: EmailApplyReview[];
  hasMore: boolean;
}

export interface AIApplyOpenApplication {
  applicationId: string;
  runId: string;
}

export interface AIApplySkip {
  id: string;
  title?: string;
  reason: string;
  conflict?: ReapplyConflict;
}

const BASE = '/api/jobs/ai-apply';

export async function getAIApplyOverview(signal?: AbortSignal): Promise<AIApplyOverview> {
  return apiRequestOrThrow<AIApplyOverview>(BASE, signal ? { signal } : {});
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

export type AIApplySettingsPatch = Partial<
  Pick<
    AIApplySettings,
    | 'enabled'
    | 'mode'
    | 'acceptRequiredConsents'
    | 'autoThreshold'
    | 'reviewQueueCap'
    | 'autoTailor'
    | 'dailyLimit'
    | 'reapplyCooldownDays'
  >
>;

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

/** Updates the candidate's shared employer-portal username and/or password. */
export async function updateAIApplyCredentials(input: {
  username?: string;
  password?: string;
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

/** Queues jobs (by job id) and/or tracked applications for AI Apply. */
export async function queueAIApply(input: {
  jobIds?: string[];
  applicationIds?: string[];
  origin?: 'manual' | 'auto' | 'hybrid';
  resumeId?: string;
  resumeVariantId?: string;
  forceReapply?: boolean;
}): Promise<{ queued: AIApplyRun[]; newlyQueued?: number; skipped: AIApplySkip[] }> {
  return apiRequestOrThrow<{ queued: AIApplyRun[]; newlyQueued?: number; skipped: AIApplySkip[] }>(
    `${BASE}/runs`,
    {
      method: 'POST',
      body: JSON.stringify({
        jobIds: input.jobIds ?? [],
        applicationIds: input.applicationIds ?? [],
        ...(input.origin ? { origin: input.origin } : {}),
        ...(input.resumeId ? { resumeId: input.resumeId } : {}),
        ...(input.resumeVariantId ? { resumeVariantId: input.resumeVariantId } : {}),
        ...(input.forceReapply ? { forceReapply: true } : {}),
      }),
    },
  );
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

const REASON_COPY: Record<string, string> = {
  'email-pending': 'The email is being delivered and retries on its own.',
  'email-review': 'The email needs a check in Email reviews before it is resent.',
  'rate-limited': 'The employer site kept limiting requests; apply yourself or retry later.',
  blocked: 'The employer site blocked automated applications; apply yourself.',
  captcha: 'The site asked for a CAPTCHA.',
  consent: 'A privacy or terms box needs your OK.',
  signature: 'The employer form needs your signature.',
  attestation: 'The employer form needs your personal confirmation.',
  verification: 'The verification email did not arrive in time.',
  account: 'The site’s sign-in needs you.',
  'account-site': 'The site sent AI Apply to a sign-in page it does not recognise.',
  'changed-page': 'The application page changed. Check the open tab before continuing.',
  stuck: 'The page stopped moving forward.',
  'no-submit-button': 'AI Apply could not find the Submit button.',
  stopped: 'The runner was turned off mid-application.',
  'uncertain-submit':
    'AI Apply lost contact near Submit. Check the employer site or confirmation email before retrying.',
  timeout: 'The application took too long.',
  closed: 'The tab was closed before it finished.',
  'max-pages': 'The application had more pages than AI Apply follows.',
  'no-form': 'No application form was found (it may already be submitted).',
  'invalid-url': 'The apply link is not a web page.',
  'invalid-packet': 'The application details were incomplete.',
  interrupted: 'Chrome restarted the extension mid-application.',
  error: 'The page hit an error.',
};

/** A server-written reason ("canceled by you") as a sentence. */
function sentence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  const capped = trimmed.charAt(0).toLocaleUpperCase() + trimmed.slice(1);
  return /[.!?…]$/.test(capped) ? capped : `${capped}.`;
}

/** Why a run is waiting on the candidate (or failed), in plain words. */
export function needsUserReason(reason = ''): string {
  if (reason.startsWith('unknown-field:')) {
    return `It needs your answer to “${reason.slice('unknown-field:'.length).trim()}”.`;
  }
  if (reason === 'failed') return 'The application did not finish.';
  return REASON_COPY[reason] ?? (reason ? sentence(reason) : 'The page needs you.');
}

/** Why a canceled run stopped: the server's words when it gave some. */
export function canceledReason(reason = ''): string {
  return reason ? sentence(reason) : 'Canceled before it was sent.';
}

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
): Promise<PreflightResponse> {
  return apiRequestOrThrow<PreflightResponse>(`${BASE}/preflight`, {
    method: 'POST',
    body: JSON.stringify({ jobIds, applicationIds }),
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
