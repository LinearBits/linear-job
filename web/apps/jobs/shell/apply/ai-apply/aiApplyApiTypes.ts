import type { ReapplyConflict } from '@jobs/shell/jobs/data/featuresApi';

/** AI Apply: shared types and defaults for the apply agent API. */

export type AIApplyMode = 'manual' | 'auto' | 'hybrid';

/** Who picked a run's job (jobtrace_ai_apply_runs.origin, migration 395). */
export type AIApplyRunOrigin = 'manual' | 'auto' | 'hybrid';

export type AIApplyRunStatus =
  | 'queued'
  | 'running'
  | 'needs_user'
  | 'submitted'
  | 'failed'
  | 'canceled';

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
  /** Hold a run at Submit until you approve the answers AI wrote (on unless turned off). */
  reviewBeforeSubmit?: boolean;
  /** When AI Apply was turned on, under which terms, and by whom; null before it was. */
  consent?: AIApplyConsent | null;
}

export interface AIApplyConsent {
  at: string;
  version: string;
  actor: 'self' | 'admin';
}

/** A free-text answer AI Apply wrote that waits for approval, or one you approved. */
export interface ReviewedAnswer {
  question: string;
  answer: string;
}

/** A page capture the runner took: the review page before Submit, or the confirmation. */
export interface AIApplyScreenshot {
  id: string;
  kind: 'review' | 'confirmation';
  contentType: string;
  size: number;
  capturedAt: string;
  /** Session route that serves the image. */
  url: string;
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
  /** False for a question about this employer: its answer is never used for another job. */
  reusable?: boolean;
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
  /** The shared portal password is under 12 characters or a common one. */
  sharedPasswordWeak?: boolean;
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
  resumeSnapshot?: {
    resumeId?: string;
    variantId?: string;
    filename: string;
    contentType: string;
    sha256: string;
    size: number;
    uploadedAt?: string;
  };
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
  /** You approved this run's answers; it submits them as approved. */
  approved?: boolean;
  approvedAnswers?: ReviewedAnswer[];
  /** The answers a review-before-submit hold waits on. */
  reviewAnswers?: ReviewedAnswer[];
  proofScreenshots?: AIApplyScreenshot[];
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
  credits: {
    balance: number | null;
    monthly: number | null;
    trial?: boolean;
    trialLimit?: number;
    reserved?: number;
  };
  entitled: boolean;
  accountSites: string[];
  /** Today's usage against the pacing limits; null when the server has none. */
  pacing?: AIApplyPacing | null;
  /** Whether AI can draft answers right now (BYOK or LinearBits AI). */
  aiAvailable?: boolean;
  /** Inline launch-readiness summary for the control rail. */
  readiness?: AIApplyReadiness;
}

export interface AIApplyReadinessItem {
  id: string;
  label: string;
  status: 'ok' | 'warn' | 'blocker';
  detail: string;
  actionKey?: string;
}

export interface AIApplyReadiness {
  ready: boolean;
  score: number;
  blockersCount: number;
  warningsCount: number;
  answerCount: number;
  unansweredCount: number;
  missingVault?: string[];
  items: AIApplyReadinessItem[];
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
  status?: AIApplyRunStatus;
}

export interface AIApplySkip {
  id: string;
  title?: string;
  reason: string;
  conflict?: ReapplyConflict;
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
    | 'reviewBeforeSubmit'
  >
>;
