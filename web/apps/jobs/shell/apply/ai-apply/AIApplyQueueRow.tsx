import {
  ArrowUpToLineIcon,
  CheckIcon,
  ExternalLinkIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  XCircleIcon,
} from 'lucide-react';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import type { AIApplyRun } from './aiApplyApi';
import {
  APPLY_STAGES,
  applyHost,
  atsProviderLabel,
  canRetryRun,
  needsReviewBeforeRetry,
  runProgress,
  timeAgo,
} from './aiApplyHelpers';
import { needsUserReason } from './aiApplyReasonCopy';
import { awaitingAnswerApproval } from './aiApplyReviewApi';
import { safeExternalUrl } from '@jobs/lib/utils/url';

export function AIApplyQueueRow({
  run,
  selected,
  checked,
  pending,
  now,
  onToggleCheck,
  onSelectRun,
  onPrioritizeRun,
  onRunAction,
  onViewProof,
}: {
  run: AIApplyRun;
  selected: boolean;
  checked: boolean;
  pending: boolean;
  now: number;
  onToggleCheck: (id: string) => void;
  onSelectRun: (run: AIApplyRun) => void;
  onPrioritizeRun: (run: AIApplyRun) => void;
  onRunAction: (
    run: AIApplyRun,
    action: 'cancel' | 'retry' | 'complete',
    confirmNotSubmitted?: boolean,
  ) => void;
  onViewProof: (run: AIApplyRun) => void;
}) {
  const title = run.jobTitle || 'Untitled role';
  const company = run.jobCompany || '';
  const ats = atsProviderLabel(run.atsProvider) || applyHost(run.applyUrl);
  const progress = runProgress(run);
  const stageName =
    progress > 0 ? APPLY_STAGES[Math.min(progress - 1, APPLY_STAGES.length - 1)] : '';
  const externalUrl = safeExternalUrl(run.applyUrl);
  const canRetry = run.channel === 'browser' && canRetryRun(run);
  const reviewRequired = needsReviewBeforeRetry(run);
  const finishable = run.status === 'needs_user' && (!reviewRequired || !canRetry);
  const label = `${title}${company ? ` at ${company}` : ''}`;
  const blockerText = run.status === 'needs_user' ? needsUserReason(run.reason) : '';

  return (
    <li data-selected={selected ? 'true' : undefined} className="ai-qrow">
      <div className="relative z-[1] flex items-center gap-1.5">
        <input
          type="checkbox"
          aria-label={`Select ${label}`}
          checked={checked}
          onChange={() => onToggleCheck(run.id)}
          className="size-3.5 shrink-0 accent-[var(--accent)]"
        />
        <span className="ai-qrow__dot" data-status={run.status} aria-hidden />
      </div>

      <button
        tabIndex={0}
        type="button"
        aria-pressed={selected}
        aria-label={label}
        onClick={() => onSelectRun(run)}
        className="ai-qrow__trigger"
      >
        <span className="flex min-w-0 items-baseline gap-1 text-[12px] leading-4">
          <span className="min-w-0 truncate font-medium text-ink">{title}</span>
          {company ? (
            <span className="shrink-0 truncate text-[11px] text-ink3">{company}</span>
          ) : null}
        </span>
        <span className="flex min-w-0 items-center gap-1 text-[11px] leading-3.5 tabular-nums text-ink3">
          {run.status === 'running' ? (
            <span className="font-medium text-ink2">
              {stageName || 'Running'} {progress}/5
            </span>
          ) : run.status === 'needs_user' ? (
            <span className="truncate font-medium text-warn" title={blockerText}>
              {blockerText}
            </span>
          ) : (
            <span>{timeAgo(run.queuedAt, now) || 'Queued'}</span>
          )}
          {ats && run.status !== 'needs_user' ? (
            <>
              <span aria-hidden>·</span>
              <span className="truncate">{ats}</span>
            </>
          ) : null}
        </span>
        {run.status === 'running' ? (
          <span
            role="progressbar"
            aria-label={`${title} application progress`}
            aria-valuemin={0}
            aria-valuemax={APPLY_STAGES.length}
            aria-valuenow={progress}
            aria-valuetext={stageName || 'Starting'}
            className="mt-1 block h-0.5 w-full overflow-hidden rounded-full bg-[var(--jobs-hairline)]"
          >
            <span
              className="block h-full rounded-full bg-[var(--accent)] transition-[width]"
              style={{
                width: `${Math.round((progress / APPLY_STAGES.length) * 100)}%`,
              }}
            />
          </span>
        ) : null}
      </button>

      <div className="relative z-[1] flex shrink-0 items-center gap-1">
        {run.status === 'needs_user' && (reviewRequired || awaitingAnswerApproval(run)) ? (
          <button
            tabIndex={0}
            type="button"
            aria-label={`Review ${reviewRequired ? 'outcome' : 'answers'} for ${title}`}
            onClick={() => onSelectRun(run)}
            className="rounded bg-warnbg px-1.5 py-0.5 text-[11px] font-semibold text-warn hover:brightness-95"
          >
            Review
          </button>
        ) : finishable ? (
          <button
            tabIndex={pending ? -1 : 0}
            type="button"
            disabled={pending}
            onClick={() => onRunAction(run, 'complete')}
            className="rounded bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 text-[11px] font-medium text-ink2 hover:text-ink disabled:opacity-50"
          >
            I finished it
          </button>
        ) : null}
        <MoreMenu label={`Actions for ${label}`} iconOnly width={200} hue="indigo">
          {(close) => (
            <>
              {run.status === 'queued' ? (
                <MenuItem
                  icon={ArrowUpToLineIcon}
                  label="Move to top"
                  close={close}
                  disabled={pending}
                  onClick={() => onPrioritizeRun(run)}
                />
              ) : null}
              {finishable ? (
                <MenuItem
                  icon={CheckIcon}
                  label="I finished it"
                  close={close}
                  disabled={pending}
                  onClick={() => onRunAction(run, 'complete')}
                />
              ) : null}
              {canRetry && !reviewRequired && !awaitingAnswerApproval(run) ? (
                <MenuItem
                  icon={RotateCcwIcon}
                  label="Retry"
                  close={close}
                  disabled={pending}
                  onClick={() => onRunAction(run, 'retry')}
                />
              ) : null}
              {run.status === 'submitted' ? (
                <MenuItem
                  icon={ShieldCheckIcon}
                  label="View proof"
                  close={close}
                  opensDialog
                  onClick={() => onViewProof(run)}
                />
              ) : null}
              {externalUrl ? (
                <MenuItem
                  icon={ExternalLinkIcon}
                  label="Employer site"
                  close={close}
                  onClick={() => window.open(externalUrl, '_blank', 'noopener,noreferrer')}
                />
              ) : null}
              <MenuItem
                icon={XCircleIcon}
                label="Cancel"
                close={close}
                disabled={pending}
                onClick={() => onRunAction(run, 'cancel')}
              />
            </>
          )}
        </MoreMenu>
      </div>
    </li>
  );
}
