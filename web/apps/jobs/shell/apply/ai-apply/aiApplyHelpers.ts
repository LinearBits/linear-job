import { quotedCsvCell as csvCell } from '@linearbits/shared/csv';
import { aiProviderLabel } from '@/lib/integrations/aiProviderLabels';
import { sourceLabel } from '@jobs/shell/jobs/data/jobLabels';
import type { AnswerCategory } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import {
  canceledReason,
  needsUserReason,
  type AIApplyHoldReason,
  type AIApplyRun,
  type AIApplyRunAnswer,
  type AIApplyRunStatus,
  type SiteAccount,
} from './aiApplyApi';

/** Where an answer saved from a run's unknown question is filed in the library. */
export const ANSWER_CATEGORIES: { id: AnswerCategory; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'work_auth', label: 'Work authorization' },
  { id: 'compensation', label: 'Compensation' },
  { id: 'relocation', label: 'Relocation' },
  { id: 'motivation', label: 'Motivation' },
  { id: 'eeo', label: 'EEO' },
];

export const STATUS_COPY: Record<AIApplyRunStatus, { label: string; tone: string }> = {
  queued: { label: 'Queued', tone: 'bg-[var(--jobs-muted-fill)] text-ink2' },
  running: { label: 'Applying', tone: 'bg-[var(--jobs-muted-fill)] text-ink' },
  needs_user: { label: 'Needs you', tone: 'bg-[var(--jobs-muted-fill)] text-warn' },
  submitted: { label: 'Applied', tone: 'bg-[var(--jobs-muted-fill)] text-good' },
  failed: { label: 'Failed', tone: 'bg-[var(--jobs-muted-fill)] text-bad' },
  canceled: { label: 'Canceled', tone: 'bg-[var(--jobs-muted-fill)] text-ink3' },
};

/** History state on the page's own address rewrites, so they never read as a followed link. */
export const AI_APPLY_OWN_REWRITE = { aiApplyRewrite: true } as const;

/** Activity's filters in the address: `?q=`, `?status=`, `?source=`, `?sort=oldest`. */
export const ACTIVITY_FILTER_PARAMS = ['q', 'status', 'source', 'sort'] as const;
export type ActivityFilterParam = (typeof ACTIVITY_FILTER_PARAMS)[number];

export interface ActivityFilters {
  query: string;
  status: AIApplyRunStatus | 'all';
  origin: AIApplyRun['origin'] | 'all';
  newestFirst: boolean;
}

/** Activity's filters read from the address; unknown values fall back to showing everything. */
export function activityFiltersFromUrl(params: URLSearchParams): ActivityFilters {
  const status = params.get('status') ?? '';
  const source = params.get('source');
  return {
    query: (params.get('q') ?? '').slice(0, 120),
    status: Object.hasOwn(STATUS_COPY, status) ? (status as AIApplyRunStatus) : 'all',
    origin: source === 'manual' || source === 'auto' || source === 'hybrid' ? source : 'all',
    newestFirst: params.get('sort') !== 'oldest',
  };
}

export const STEP_COPY: Record<string, string> = {
  open: 'Opened the apply page',
  'apply-button': 'Clicked Apply',
  signup: 'Created a site account',
  signin: 'Signed in',
  verify: 'Entered the email verification',
  fill: 'Filled the form',
  upload: 'Attached your résumé',
  answers: 'Answered screening questions',
  next: 'Went to the next page',
  submit: 'Clicked Submit',
  confirm: 'Saw the confirmation',
  retry: 'Another attempt requested',
  captcha: 'Stopped at a CAPTCHA',
  error: 'Hit an error',
};

/** An empty AI draft: no AI right now, or a question only the candidate can answer. */
export const NO_AI_DRAFT =
  "AI couldn't draft this one: AI isn't available right now, or the question needs your own answer. Type it below.";

export const APPLY_STAGES = ['Opened', 'Account', 'Form', 'Finishing', 'Confirmed'] as const;

function currentAttemptSteps<T extends { step: string }>(run: { steps: readonly T[] }): T[] {
  return run.steps.slice(run.steps.findLastIndex((step) => step.step === 'retry') + 1);
}

/** Which of the five APPLY_STAGES a run has reached (0 = not started). */
export function runProgress(run: {
  status: AIApplyRunStatus;
  steps: readonly Pick<AIApplyRun['steps'][number], 'step'>[];
}): number {
  if (run.status === 'submitted') return 5;
  if (run.status === 'queued') return 0;
  const steps = new Set(currentAttemptSteps(run).map((step) => step.step));
  if (steps.size === 0) return 0;
  if (steps.has('confirm')) return run.status === 'running' ? 5 : 4;
  if (steps.has('submit') || steps.has('next')) return 4;
  if (steps.has('fill') || steps.has('upload') || steps.has('answers')) return 3;
  if (steps.has('signup') || steps.has('signin') || steps.has('verify')) return 2;
  return 1;
}

/**
 * The AI providers a step used that its own detail does not already name, so
 * "2 AI via Anthropic" is not followed by a second "AI: Anthropic".
 */
export function unmentionedProviders(step: { detail?: string; providers?: string[] }): string[] {
  const detail = (step.detail ?? '').toLowerCase();
  return [...new Set((step.providers ?? []).map(aiProviderLabel))].filter(
    (label) => !detail.includes(label.toLowerCase()),
  );
}

export { aiApplyCountsKey, displayRunCompany, isAtsCompanyHostname } from './aiApplyCompany';

/** An application system's name ("ashby" → "Ashby"); empty for none or the generic fallback. */
export function atsProviderLabel(provider?: string): string {
  return provider && provider !== 'generic' ? sourceLabel(provider) : '';
}

export function applyHost(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? parsed.hostname : '';
  } catch {
    return '';
  }
}

export function timeAgo(iso?: string, now = Date.now()): string {
  if (!iso) return '';
  const at = Date.parse(iso);
  // A missing or garbled timestamp says nothing rather than "NaN" or "Invalid Date".
  if (!Number.isFinite(at)) return '';
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  const date = new Date(at);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

/** A step's clock time; empty for a garbled timestamp. */
export function stepTime(iso: string): string {
  const at = Date.parse(iso);
  return Number.isFinite(at)
    ? new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : '';
}

/**
 * Whether Retry can work: the server only requeues a browser run whose
 * application is still waiting to be sent (not applied, interviewing, …).
 */
export function canRetryRun(
  run: Pick<AIApplyRun, 'status' | 'channel' | 'applicationStatus'>,
): boolean {
  if (run.status !== 'failed' && run.status !== 'canceled' && run.status !== 'needs_user') {
    return false;
  }
  return !run.applicationStatus || run.applicationStatus === 'saved';
}

const SITE_ACCOUNT_STATUS: Record<SiteAccount['status'], string> = {
  created: 'Created by AI Apply',
  verified: 'Verified',
  failed: 'Sign-up failed',
};

export function siteAccountStatusLabel(account: Pick<SiteAccount, 'status' | 'createdBy'>): string {
  if (account.status === 'created' && account.createdBy === 'user') return 'Saved by you';
  return SITE_ACCOUNT_STATUS[account.status] ?? 'Saved';
}

/** Queued emails go out when their hold ends, not in queue order, so they cannot be moved. */
export function canPrioritizeRun(run: AIApplyRun): boolean {
  return run.status === 'queued' && run.channel !== 'email';
}

export function needsReviewBeforeRetry(run: AIApplyRun): boolean {
  return (
    run.reason === 'uncertain-submit' ||
    currentAttemptSteps(run).some((step) => step.step === 'submit' || step.step === 'confirm')
  );
}

function unknownField(reason?: string): string | null {
  if (!reason || !reason.startsWith('unknown-field:')) return null;
  return reason.slice('unknown-field:'.length).trim() || null;
}

/** The required file a run stopped on: no typed answer can fill it. */
export function missingFile(run: Pick<AIApplyRun, 'reason' | 'steps'>) {
  const label = unknownField(run.reason);
  if (!label) return null;
  const last = currentAttemptSteps(run).at(-1);
  if (last?.step !== 'upload') return null;
  return { label, downloadFailed: /^could not download/i.test(last.detail ?? '') };
}

/** The question a run stopped on, when a typed answer can get it past there. */
export function unansweredQuestion(run: Pick<AIApplyRun, 'reason' | 'steps'>): string | null {
  return missingFile(run) ? null : unknownField(run.reason);
}

/** Older Companions report the first 80 characters of a question; a shorter one is whole. */
const CUT_QUESTION_MIN = 70;

/**
 * The run's own row for the question it stopped on. The reason may hold only the
 * start of a long question; the row keeps all of it, and an answer is matched to that.
 */
export function openQuestionRow(
  question: string,
  answers: readonly AIApplyRunAnswer[],
): AIApplyRunAnswer | undefined {
  const open = answers.filter((row) => row.source === 'none');
  const whole = open.find((row) => row.label.trim() === question);
  if (whole || question.length < CUT_QUESTION_MIN) return whole;
  const begun = open.filter((row) => row.label.trim().startsWith(question));
  return begun.length === 1 ? begun[0] : undefined;
}

export function isAccountBlocker(reason?: string): boolean {
  return reason === 'account' || reason === 'account-site';
}

export interface BlockerGuidance {
  title: string;
  actionHint: string;
}

const ROOT_CAUSES: Record<string, { label: string; fix: string }> = {
  consent: { label: 'Terms or privacy agreement', fix: '~1 min' },
  signature: { label: 'Your signature', fix: '~1 min' },
  attestation: { label: 'Your personal confirmation', fix: '~1 min' },
  'job-board': { label: 'Job-board page', fix: '~3 min' },
  'posting-closed': { label: 'The job is closed', fix: 'Nothing to' },
  blocked: { label: 'Employer site blocks automation', fix: '~5 min' },
  'rate-limited': { label: 'Employer site limited requests', fix: '~5 min' },
  'email-pending': { label: 'Email still being delivered', fix: 'Nothing to' },
  'email-review': { label: 'Email waiting for a check', fix: '~1 min' },
  'invalid-url': { label: 'Apply link is not a web page', fix: '~2 min' },
  'no-form': { label: 'No application form found', fix: '~2 min' },
  timeout: { label: 'Employer site timed out', fix: '~2 min' },
  'changed-page': { label: 'Application page changed', fix: '~2 min' },
  'no-submit-button': { label: 'Submit button not found', fix: '~2 min' },
  stuck: { label: 'Page stopped moving forward', fix: '~2 min' },
};

/** What stopped a run, in a few words, with a rough fix time. */
export function runRootCause(run: AIApplyRun): { label: string; fix: string } {
  if (missingFile(run)) return { label: 'A file the form needs', fix: '~2 min' };
  if (unansweredQuestion(run)) return { label: 'Custom screening question', fix: '~30 sec' };
  if (run.reason === 'review-before-submit') {
    return { label: 'Answers waiting for your approval', fix: '~1 min' };
  }
  if (run.reason?.startsWith('expired after waiting ')) {
    return { label: 'Expired while waiting for you', fix: '~1 min' };
  }
  if (isAccountBlocker(run.reason)) return { label: 'Employer site credentials', fix: '~1 min' };
  if (run.reason === 'verification') return { label: 'Email verification code', fix: '~30 sec' };
  if (run.reason === 'captcha') return { label: 'Human verification / CAPTCHA', fix: '~1 min' };
  if (needsReviewBeforeRetry(run)) return { label: 'Submission state review', fix: '~2 min' };
  return (
    ROOT_CAUSES[run.reason ?? ''] ?? { label: 'The application did not finish', fix: '~2 min' }
  );
}

/** `answer` says what the page offers for an open question: a retry with it, only saving it, or nothing. */
export function blockerGuidance(
  run: AIApplyRun,
  answer: 'retry' | 'save' | 'none' = 'retry',
): BlockerGuidance {
  const reason = run.reason ?? '';
  // Only a run that waits for the person offers "I finished it".
  const finish =
    run.status === 'failed' ? 'mark the job as applied in your tracker' : 'choose “I finished it”';
  const file = missingFile(run);
  if (file?.downloadFailed) {
    return {
      title: 'Your résumé could not be attached',
      actionHint: `Retry, or attach it in the employer tab and submit there, then ${finish}.`,
    };
  }
  if (file) {
    return {
      title: `The form needs a file for “${file.label}”`,
      actionHint: `Attach it in the employer tab and submit there, then ${finish}. Retrying stops at the same place.`,
    };
  }
  if (unansweredQuestion(run)) {
    return {
      title: 'Employer form asked an unanswered question',
      actionHint:
        answer === 'retry'
          ? 'Answer it below and retry, or finish in the employer tab.'
          : `Answer it in the employer tab and submit there, then ${finish}.${answer === 'save' ? ' You can also save your answer below for later forms.' : ''}`,
    };
  }
  if (reason.startsWith('expired after waiting ')) {
    return {
      title: needsUserReason(reason),
      actionHint:
        'This run waited past the limit and freed its credit. Retry to start a fresh run, or apply directly on the employer site.',
    };
  }
  switch (reason) {
    case 'posting-closed':
      return {
        title: 'This job is closed',
        actionHint:
          'The employer page says it no longer takes applications. Check the posting before you retry.',
      };
    case 'blocked':
    case 'rate-limited':
      return {
        title: needsUserReason(reason),
        actionHint: `Open the employer site and apply there, then ${finish}.${run.status === 'failed' ? ' Or try again later.' : ''}`,
      };
    case 'review-before-submit':
      return {
        title: 'Approve the answers AI Apply wrote',
        actionHint:
          'AI Apply stopped before Submit. Check the answers below, edit any, and approve them to send the application.',
      };
    case 'captcha':
      return {
        title: 'Human verification (CAPTCHA) required',
        actionHint: `Open the handed-off employer tab, solve the challenge and submit, then ${finish}.`,
      };
    case 'consent':
    case 'signature':
    case 'attestation':
      return {
        title: 'Personal agreement or signature required',
        actionHint:
          'AI Apply pauses before legal terms, signatures, or attestations. Review and submit in the employer tab, then mark finished.',
      };
    case 'account':
    case 'account-site':
      return {
        title: 'Employer site sign-in needs attention',
        actionHint:
          'Check or update the saved credentials for this employer portal below, then sign in or retry.',
      };
    case 'verification':
      return {
        title: 'Email verification code did not arrive in time',
        actionHint:
          'Check your Jobs inbox for a verification email from this employer, complete sign-in in the tab, or retry.',
      };
    case 'uncertain-submit':
      return {
        title: 'Check whether the application already went through',
        actionHint:
          'Contact was lost right around Submit. Check your Jobs inbox or the employer portal before retrying so you do not double-apply.',
      };
    case 'email-pending':
      return {
        title: needsUserReason(reason),
        actionHint: 'There is nothing to do. Cancel the run to stop the email from being sent.',
      };
    case 'email-review':
      return {
        title: needsUserReason(reason),
        actionHint: 'Open Email reviews in the queue and confirm whether the email was sent.',
      };
    case 'job-board':
      return {
        title: 'This is a job-board page (LinkedIn, Indeed, …)',
        actionHint:
          'AI Apply does not apply through job boards. Finish it there, or open the employer’s own site.',
      };
    case 'changed-page':
    case 'no-submit-button':
    case 'stuck':
      return {
        title: 'Application page needs manual review',
        actionHint:
          'Open the employer tab to inspect what is still unfilled or click Submit, then mark as finished or retry.',
      };
    default:
      return {
        title: needsUserReason(reason),
        actionHint: 'Continue in the handed-off employer tab or retry when ready.',
      };
  }
}

/** The one line in a list that says why a run waits or failed. */
export function stopReason(run: Pick<AIApplyRun, 'reason' | 'steps'>): string {
  const file = missingFile(run);
  if (file?.downloadFailed) return 'Your résumé could not be attached.';
  return file ? `It needs a file for “${file.label}”.` : needsUserReason(run.reason);
}

export function sameRunView(before: AIApplyRun, after: AIApplyRun): boolean {
  return (
    before.id === after.id &&
    before.applicationId === after.applicationId &&
    before.jobId === after.jobId &&
    before.origin === after.origin &&
    before.channel === after.channel &&
    before.updatedAt === after.updatedAt &&
    before.status === after.status &&
    before.atsProvider === after.atsProvider &&
    before.siteKey === after.siteKey &&
    before.attempts === after.attempts &&
    before.totalAttempts === after.totalAttempts &&
    before.reason === after.reason &&
    before.confirmation === after.confirmation &&
    before.creditCharged === after.creditCharged &&
    before.queuedAt === after.queuedAt &&
    before.startedAt === after.startedAt &&
    before.finishedAt === after.finishedAt &&
    before.leaseExpiresAt === after.leaseExpiresAt &&
    before.holdReason === after.holdReason &&
    before.holdUntil === after.holdUntil &&
    before.steps.length === after.steps.length &&
    before.steps.every((step, index) => {
      const next = after.steps[index];
      return (
        next !== undefined &&
        step.at === next.at &&
        step.step === next.step &&
        step.detail === next.detail &&
        step.url === next.url &&
        (step.providers?.length ?? 0) === (next.providers?.length ?? 0) &&
        (step.providers ?? []).every(
          (provider, providerIndex) => provider === next.providers?.[providerIndex],
        )
      );
    }) &&
    before.jobTitle === after.jobTitle &&
    before.jobCompany === after.jobCompany &&
    before.applyUrl === after.applyUrl
  );
}

const ORIGIN_COPY: Record<AIApplyRun['origin'], string> = {
  manual: 'Picked by me',
  auto: 'Picked for me',
  hybrid: 'Hybrid',
};

/** "2026-11-18 09:40" in local time: readable, and spreadsheets still parse it. */
function csvTime(iso: string): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '';
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function activityCsv(runs: AIApplyRun[]): string {
  const rows = [
    [
      'Role',
      'Company',
      'Status',
      'Source',
      'Channel',
      'Latest step',
      'Outcome detail',
      'AI providers',
      'Total attempts',
      'Credit charged',
      'Queued at',
      'Updated at',
    ],
    ...runs.map((run) => [
      run.jobTitle,
      run.jobCompany,
      STATUS_COPY[run.status]?.label ?? run.status,
      ORIGIN_COPY[run.origin] ?? run.origin,
      run.channel === 'email' ? 'Email' : 'Browser',
      run.steps.at(-1)?.detail || run.steps.at(-1)?.step || '',
      run.status === 'needs_user' || run.status === 'failed'
        ? stopReason(run)
        : run.status === 'submitted'
          ? run.confirmation || 'Submitted'
          : run.status === 'canceled'
            ? canceledReason(run.reason)
            : '',
      [...new Set(run.steps.flatMap((step) => step.providers ?? []))]
        .map(aiProviderLabel)
        .join(', '),
      String(run.totalAttempts ?? run.attempts),
      run.creditCharged ? 'Yes' : 'No',
      csvTime(run.queuedAt),
      csvTime(run.updatedAt),
    ]),
  ];
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
}

/** The server refuses a request that names more runs, jobs or applications than this. */
const MAX_IDS_PER_REQUEST = 50;

export function idGroups(ids: readonly string[]): string[][] {
  const groups: string[][] = [];
  for (let i = 0; i < ids.length; i += MAX_IDS_PER_REQUEST) {
    groups.push(ids.slice(i, i + MAX_IDS_PER_REQUEST));
  }
  return groups;
}

/** What to say when a cancel could not end the run, because it may already have been sent. */
export function heldCancelText(run: AIApplyRun): string {
  const title = run.jobTitle || 'This application';
  return run.channel === 'email'
    ? `Stopped sending ${title}. Confirm in Email reviews whether the email was sent.`
    : `${title} may already have been submitted. Check the employer site, then mark it finished or retry.`;
}

export function errorText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function matchingSiteAccount(
  run: AIApplyRun,
  accounts: readonly SiteAccount[],
): SiteAccount | null {
  if (accounts.length === 0) return null;
  if (run.siteKey) {
    const exact = accounts.find((account) => account.siteKey === run.siteKey);
    if (exact) return exact;
  }
  const host = applyHost(run.applyUrl);
  if (!host) return null;
  return (
    accounts.find((account) => {
      const loginHost = applyHost(account.loginUrl);
      return loginHost === host || account.siteKey.includes(host);
    }) ?? null
  );
}

const HOLD_COPY: Record<AIApplyHoldReason, string> = {
  personal_daily: 'Waiting: you reached your daily limit.',
  mode_paused: 'Waiting: applications are paused for now.',
  daily: "Waiting: today's limit is used.",
  hourly: "Waiting: this hour's limit is used.",
  gap: 'Spacing applications out.',
  site_daily: 'Waiting: already applied at this employer today.',
  site_busy: 'Waiting for the employer site to be free.',
  provider_busy: 'Waiting for the application system to be free.',
  site_pacing: 'Spacing applications to this employer.',
  site_cooldown: 'Employer site asked for a break.',
};

/** Words a queued run's pacing hold, with when it may start. */
export function queuedRunDetail(
  run: Pick<AIApplyRun, 'holdReason' | 'holdUntil'> & Partial<Pick<AIApplyRun, 'channel'>>,
  now = Date.now(),
): string {
  if (!run.holdReason) {
    return run.channel === 'email' ? 'Sending by email shortly.' : 'Waiting for the extension.';
  }
  const copy = HOLD_COPY[run.holdReason] ?? 'Pacing applications.';
  const until = run.holdUntil ? Date.parse(run.holdUntil) : NaN;
  if (!Number.isFinite(until) || until <= now) return copy;
  return `${copy} Next try ${formatHoldTime(until, now)}.`;
}

export function formatHoldTime(until: number, now = Date.now()): string {
  const minutes = Math.round((until - now) / 60_000);
  if (minutes < 1) return 'in under a minute';
  if (minutes < 60) return `in ${minutes} min`;
  const date = new Date(until);
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const today = new Date(now);
  if (today.toDateString() === date.toDateString()) return `at ${time}`;
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  if (tomorrow.toDateString() === date.toDateString()) return `tomorrow at ${time}`;
  const day = date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  return `on ${day} at ${time}`;
}
