import {
  CheckIcon,
  ExternalLinkIcon,
  ListOrderedIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  XCircleIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { CompanyAvatar, sourceLabel } from '@jobs/shell/hub/shared/hubUi';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { APPLY_BTN_SECONDARY, APPLY_BTN_SOFT } from '../applyUi';
import { needsUserReason, type AIApplyRun } from './aiApplyApi';
import { awaitingAnswerApproval } from './aiApplyReviewApi';
import {
  APPLY_STAGES,
  STEP_COPY,
  applyHost,
  canRetryRun,
  displayRunCompany,
  extractUnknownFieldQuestion,
  needsReviewBeforeRetry,
  queuedRunDetail,
  runProgress,
  stepTime,
  timeAgo,
  unmentionedProviders,
} from './aiApplyHelpers';
import { safeExternalUrl } from '@jobs/lib/utils/url';

type RunRowAction = (
  run: AIApplyRun,
  action: 'cancel' | 'retry' | 'complete',
  confirmNotSubmitted?: boolean,
) => void;

interface RunRowUIState {
  open: boolean;
  reviewing: boolean;
  confirmNotSubmitted: boolean;
}

const OUTCOME: Record<string, { label: string; tone: string }> = {
  interviewing: { label: 'Interviewing', tone: 'text-good' },
  offer: { label: 'Offer', tone: 'text-good' },
  rejected: { label: 'Rejected', tone: 'text-ink3' },
  withdrawn: { label: 'Withdrawn', tone: 'text-ink3' },
};

const STATUS_WORD: Record<AIApplyRun['status'], { label: string; tone: string }> = {
  queued: { label: 'Queued', tone: 'text-ink3' },
  running: { label: 'Applying', tone: 'text-ink' },
  needs_user: { label: 'Needs you', tone: 'text-warn' },
  submitted: { label: 'Applied', tone: 'text-good' },
  failed: { label: 'Failed', tone: 'text-bad' },
  canceled: { label: 'Canceled', tone: 'text-ink3' },
};

/** One word for where a run stands; a finished run takes its tracker outcome. */
export function runStatusWord(run: AIApplyRun): { label: string; tone: string } {
  const open = run.status === 'queued' || run.status === 'running' || run.status === 'needs_user';
  const outcome = !open && run.applicationStatus ? OUTCOME[run.applicationStatus] : undefined;
  return outcome ?? STATUS_WORD[run.status];
}

/** The one line under a blocked or failed row that says why. */
function reasonLine(run: AIApplyRun): string {
  if (run.status === 'needs_user') return needsUserReason(run.reason);
  if (run.status === 'failed') {
    return run.reason ? needsUserReason(run.reason) : 'Did not finish automatically.';
  }
  return '';
}

export interface AIApplyRunRowProps {
  run: AIApplyRun;
  application?: Application | null | undefined;
  /** The AI Apply action in flight, if any; the row disables its actions meanwhile. */
  busy: string | null;
  now: number;
  ui: RunRowUIState;
  selected?: boolean;
  /** Show the status word (lists not already grouped by status). */
  showStatus?: boolean;
  as?: 'li' | 'div';
  onUIChange: (patch: Partial<RunRowUIState>) => void;
  onAction: RunRowAction;
  /** Present when an inspector shows the run; review and steps then open there. */
  onSelect?: ((run: AIApplyRun) => void) | undefined;
  onViewProof?: ((run: AIApplyRun) => void) | undefined;
}

/**
 * A compact AI Apply run: logo, title and company, where it stands in words
 * ("Form · 3/5"), the reason when it needs you, at most one inline action and
 * a ⋯ menu for the rest. The full stepper lives in the inspector.
 */
export function AIApplyRunRow({
  run,
  application = null,
  busy,
  now,
  ui,
  selected = false,
  showStatus = true,
  as = 'li',
  onUIChange,
  onAction,
  onSelect,
  onViewProof,
}: AIApplyRunRowProps) {
  const Tag = as;
  const pending = busy !== null;
  const title = run.jobTitle || 'Untitled role';
  const job = application?.job ?? null;
  const company = displayRunCompany(run.jobCompany, application?.jobCompany, run.applyUrl);
  const host = applyHost(run.applyUrl);
  const externalUrl = safeExternalUrl(run.applyUrl);
  const progress = runProgress(run);
  const reviewRequired = needsReviewBeforeRetry(run);
  // Retry only where the server can requeue: a browser run whose application
  // still waits to be sent. An email run is resolved from its email review.
  const canRetry = run.channel === 'browser' && canRetryRun(run);
  const totalAttempts = run.totalAttempts ?? run.attempts;
  const lastStep = run.steps[run.steps.length - 1];
  const status = runStatusWord(run);
  const atsText =
    run.atsProvider && run.atsProvider !== 'generic' ? sourceLabel(run.atsProvider) : host;
  const reason = reasonLine(run);
  const question = extractUnknownFieldQuestion(run.reason);
  const open = run.status === 'queued' || run.status === 'running' || run.status === 'needs_user';
  // Where an open or failed browser run got to; "Applied" already says a sent one is done.
  const showProgress =
    run.channel === 'browser' &&
    (run.status === 'running' ||
      ((run.status === 'needs_user' || run.status === 'failed') && progress > 0));

  const activeTime =
    run.status === 'queued'
      ? run.queuedAt
      : run.status === 'running'
        ? lastStep?.at || run.startedAt || run.updatedAt
        : run.finishedAt || run.updatedAt || run.startedAt || run.queuedAt;
  const timeLabel = run.status === 'running' ? (lastStep ? 'last step ' : 'started ') : '';
  const stageLabel =
    run.status === 'submitted'
      ? 'Confirmed'
      : progress > 0
        ? APPLY_STAGES[Math.min(progress - 1, APPLY_STAGES.length - 1)]
        : 'Starting';

  const finishable = run.status === 'needs_user' && (!reviewRequired || !canRetry);
  const reviewable = canRetry && reviewRequired;
  const heldForApproval = awaitingAnswerApproval(run);
  // At most one inline action, and only on a row waiting for the candidate.
  const primary: 'review' | 'answer' | 'finish' | null =
    run.status !== 'needs_user'
      ? null
      : reviewable
        ? 'review'
        : onSelect && (heldForApproval || (question && canRetry))
          ? 'answer'
          : finishable
            ? 'finish'
            : null;
  const label = `${title}${company ? ` at ${company}` : ''}`;
  const openReview = () => {
    if (onSelect) onSelect(run);
    else onUIChange({ reviewing: !ui.reviewing });
  };

  return (
    <Tag
      data-selected={selected ? 'true' : undefined}
      className={cn(
        'relative transition-colors duration-150',
        selected
          ? 'bg-[var(--jobs-muted-fill)] before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-[var(--accent)]'
          : onSelect && 'hover:bg-[color-mix(in_srgb,var(--jobs-muted-fill)_60%,transparent)]',
      )}
    >
      <div className="flex min-w-0 items-start gap-2.5 px-3 py-2.5">
        <CompanyAvatar
          name={company || title}
          logoUrl={job?.companyLogoUrl}
          slug={job?.companySlug}
          className="mt-0.5 size-7 shrink-0 rounded-md"
        />
        <div className="min-w-0 flex-1">
          <p className="flex min-w-0 items-baseline gap-1.5 text-[length:var(--fs-xs)] leading-5">
            {onSelect ? (
              // The title stretches over the row, so the whole row picks it.
              <button
                tabIndex={0}
                type="button"
                aria-pressed={selected}
                aria-label={label}
                onClick={() => onSelect(run)}
                className="min-w-0 truncate text-left font-medium text-ink after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-[var(--jh-glow)]"
              >
                {title}
              </button>
            ) : (
              <span className="min-w-0 truncate font-medium text-ink">{title}</span>
            )}
            {company ? (
              <span
                title={company}
                className="min-w-0 max-w-[40%] shrink-0 truncate text-[12px] text-ink3"
              >
                {company}
              </span>
            ) : null}
          </p>
          <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-[12px] leading-4 tabular-nums text-ink3">
            {showStatus ? (
              <span className={cn('font-medium', status.tone)}>{status.label}</span>
            ) : null}
            {showProgress ? (
              <>
                {showStatus ? <span aria-hidden>·</span> : null}
                <span
                  role="progressbar"
                  aria-label={`${title} application progress`}
                  aria-valuemin={0}
                  aria-valuemax={5}
                  aria-valuenow={progress}
                  aria-valuetext={progress === 0 ? 'Waiting' : APPLY_STAGES[progress - 1]}
                  className={cn(
                    'inline-flex items-center gap-1',
                    run.status === 'running' && 'text-ink2',
                  )}
                >
                  {run.status === 'running' ? (
                    <span
                      aria-hidden
                      className="size-1.5 animate-pulse rounded-full bg-[var(--accent)]"
                    />
                  ) : null}
                  {stageLabel} · {progress}/5
                </span>
              </>
            ) : null}
            {run.status === 'queued' ? (
              <>
                {showStatus ? <span aria-hidden>·</span> : null}
                <span className="min-w-0 truncate">{queuedRunDetail(run)}</span>
              </>
            ) : null}
            {atsText ? (
              <>
                <span aria-hidden>·</span>
                <span className="truncate">{atsText}</span>
              </>
            ) : null}
            {totalAttempts > 1 ? (
              <>
                <span aria-hidden>·</span>
                <span>{totalAttempts} tries</span>
              </>
            ) : null}
            {activeTime && timeAgo(activeTime, now) ? (
              <>
                <span aria-hidden>·</span>
                <time dateTime={activeTime}>
                  {timeLabel}
                  {timeAgo(activeTime, now)}
                </time>
              </>
            ) : null}
          </p>
          {reason ? (
            <p
              title={reason}
              className={cn(
                'mt-0.5 truncate text-[12px] leading-4',
                run.status === 'failed' ? 'text-bad' : 'text-warn',
              )}
            >
              {reason}
            </p>
          ) : null}
        </div>

        <div className="relative z-[1] flex shrink-0 items-center gap-1">
          {primary === 'review' ? (
            <button
              tabIndex={pending ? -1 : 0}
              type="button"
              className={APPLY_BTN_SOFT}
              disabled={pending}
              aria-label={`Review outcome for ${title} at ${company || 'the employer'}`}
              aria-expanded={onSelect ? undefined : ui.reviewing}
              aria-controls={!onSelect && ui.reviewing ? `ai-apply-review-${run.id}` : undefined}
              onClick={openReview}
            >
              Review outcome
            </button>
          ) : primary === 'answer' ? (
            <button
              tabIndex={0}
              type="button"
              className={APPLY_BTN_SOFT}
              onClick={() => onSelect?.(run)}
            >
              {heldForApproval ? 'Review answers' : 'Answer'}
            </button>
          ) : primary === 'finish' ? (
            <button
              tabIndex={pending ? -1 : 0}
              type="button"
              className={APPLY_BTN_SOFT}
              disabled={pending}
              onClick={() => onAction(run, 'complete')}
            >
              I finished it
            </button>
          ) : null}
          <MoreMenu label={`Actions for ${label}`} iconOnly width={208} hue="indigo">
            {(close) => (
              <>
                {finishable && primary !== 'finish' ? (
                  <MenuItem
                    icon={CheckIcon}
                    label="I finished it"
                    close={close}
                    disabled={pending}
                    onClick={() => onAction(run, 'complete')}
                  />
                ) : null}
                {reviewable && primary !== 'review' ? (
                  <MenuItem
                    icon={CheckIcon}
                    label="Review outcome"
                    close={close}
                    disabled={pending}
                    onClick={openReview}
                  />
                ) : null}
                {canRetry && !reviewRequired ? (
                  <MenuItem
                    icon={RotateCcwIcon}
                    label="Retry"
                    close={close}
                    disabled={pending}
                    onClick={() => onAction(run, 'retry')}
                  />
                ) : null}
                {run.status === 'submitted' && onViewProof ? (
                  <MenuItem
                    icon={ShieldCheckIcon}
                    label="View proof"
                    close={close}
                    opensDialog
                    onClick={() => onViewProof(run)}
                  />
                ) : null}
                {!onSelect && run.steps.length > 0 ? (
                  <MenuItem
                    icon={ListOrderedIcon}
                    label={ui.open ? 'Hide steps' : `Steps (${run.steps.length})`}
                    close={close}
                    onClick={() => onUIChange({ open: !ui.open })}
                  />
                ) : null}
                {externalUrl ? (
                  <MenuItem
                    icon={ExternalLinkIcon}
                    label="Employer site"
                    hint={host || undefined}
                    close={close}
                    onClick={() => window.open(externalUrl, '_blank', 'noopener,noreferrer')}
                  />
                ) : null}
                {open ? (
                  <MenuItem
                    icon={XCircleIcon}
                    label="Cancel"
                    close={close}
                    disabled={pending}
                    onClick={() => onAction(run, 'cancel')}
                  />
                ) : null}
              </>
            )}
          </MoreMenu>
        </div>
      </div>

      {!onSelect && reviewable && ui.reviewing ? (
        <div
          id={`ai-apply-review-${run.id}`}
          className="relative z-[1] mx-3 mb-2.5 flex flex-col gap-2 border-t border-[var(--jobs-hairline)] pt-2.5 text-[12px] text-ink2"
        >
          <label className="flex items-start gap-2 leading-4">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={ui.confirmNotSubmitted}
              onChange={(event) => onUIChange({ confirmNotSubmitted: event.target.checked })}
            />
            I checked and this application was not submitted.
          </label>
          <div className="flex flex-wrap gap-1.5">
            <button
              tabIndex={pending ? -1 : 0}
              type="button"
              className={APPLY_BTN_SOFT}
              disabled={pending}
              onClick={() => onUIChange({ reviewing: false })}
            >
              Close
            </button>
            <button
              tabIndex={pending ? -1 : 0}
              type="button"
              className={APPLY_BTN_SOFT}
              disabled={pending}
              onClick={() => onAction(run, 'complete')}
            >
              It was submitted
            </button>
            <button
              tabIndex={pending || !ui.confirmNotSubmitted ? -1 : 0}
              type="button"
              className={APPLY_BTN_SECONDARY}
              disabled={pending || !ui.confirmNotSubmitted}
              onClick={() => onAction(run, 'retry', true)}
            >
              Retry application
            </button>
          </div>
        </div>
      ) : null}

      {!onSelect && ui.open ? (
        <ol className="relative z-[1] mx-3 mb-2.5 flex flex-col gap-1 border-t border-[var(--jobs-hairline)] pt-2.5">
          {run.steps.map((step, index) => (
            <li
              key={`${step.at}-${index}`}
              className="flex gap-2 text-[length:var(--fs-tight)] leading-4 text-ink2"
            >
              <time className="w-12 shrink-0 tabular-nums text-ink3" dateTime={step.at}>
                {stepTime(step.at)}
              </time>
              <span className="min-w-0 flex-1">
                {step.detail || STEP_COPY[step.step] || step.step}
                {unmentionedProviders(step).length ? (
                  <span className="text-ink3">
                    {' · AI: '}
                    {unmentionedProviders(step).join(', ')}
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ol>
      ) : null}
    </Tag>
  );
}
