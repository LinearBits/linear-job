import { CheckIcon, Undo2Icon, XIcon } from 'lucide-react';
import type { ReviewCard } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { matchBand } from '@jobs/shell/hub/shared/hubUi';
import { cn } from '@/lib/utils/cn';
import {
  DECLINE_REASONS,
  fitPercent,
  jobPlace,
  UP_NEXT_MAX,
  type DeclinedCard,
} from './reviewDeckHelpers';

/** After a decline: an optional reason, one click, never a blocking prompt. */
export function DeclineReasonStrip({
  declined,
  onReason,
  onUndo,
  onDismiss,
}: {
  declined: DeclinedCard;
  onReason: (reason: string) => void;
  onUndo: () => void;
  onDismiss: () => void;
}) {
  const { card, reason, saving, error } = declined;
  return (
    <div
      role="group"
      aria-label={`Reason for declining ${card.job.title}`}
      className="flex min-w-0 flex-wrap items-center gap-1 rounded-lg border border-[var(--jobs-hairline)] bg-panel px-2.5 py-2"
    >
      <p className="min-w-0 flex-1 basis-40 truncate text-[length:var(--fs-xs)] text-ink2">
        <span className="font-medium text-ink">Declined {card.job.title}</span>
        {reason ? (
          <span className="text-good"> · Reason saved.</span>
        ) : (
          <span className="text-ink3"> · Why? (optional)</span>
        )}
      </p>
      {DECLINE_REASONS.map((option) => {
        const active = reason === option;
        return (
          <button
            tabIndex={saving ? -1 : 0}
            key={option}
            type="button"
            aria-pressed={active}
            disabled={saving}
            onClick={() => onReason(option)}
            className={cn(
              'inline-flex h-6 items-center gap-1 rounded-md px-2 text-[12px] font-medium transition-colors duration-150 disabled:opacity-50',
              active
                ? 'bg-[var(--jobs-muted-fill)] text-ink'
                : 'text-ink2 hover:bg-[var(--jobs-muted-fill)] hover:text-ink',
            )}
          >
            {active ? <CheckIcon className="size-3" aria-hidden /> : null}
            {option}
          </button>
        );
      })}
      <span aria-hidden className="mx-0.5 h-4 w-px bg-[var(--jobs-hairline)]" />
      <button
        tabIndex={0}
        type="button"
        onClick={onUndo}
        className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-ink2 transition-colors duration-150 hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
      >
        <Undo2Icon className="size-3" aria-hidden />
        Undo
      </button>
      <button
        tabIndex={0}
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        className="grid size-6 shrink-0 place-items-center rounded-md text-ink3 transition-colors duration-150 hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
      >
        <XIcon className="size-3.5" aria-hidden />
      </button>
      {error ? (
        <p role="alert" className="w-full text-[12px] text-bad">
          Could not save the reason. Try again.
        </p>
      ) : null}
    </div>
  );
}

/** The matches behind the top card, so the reader sees what the batch holds. */
export function UpNext({
  cards,
  onOpenJob,
}: {
  cards: readonly ReviewCard[];
  onOpenJob: (jobId: string) => void;
}) {
  const shown = cards.slice(0, UP_NEXT_MAX);
  return (
    <aside
      aria-label="Up next"
      className="flex min-w-0 flex-col gap-1 lg:border-l lg:border-[var(--jobs-hairline)] lg:pl-4"
    >
      <p className="flex items-center justify-between gap-2 px-2 text-[12px] font-medium text-ink3">
        Up next
        {cards.length > 0 ? <span className="tabular-nums">{cards.length}</span> : null}
      </p>
      {shown.length === 0 ? (
        <p className="px-2 text-[12px] leading-relaxed text-ink3">
          Last card in this batch. The next batch deals once you decide.
        </p>
      ) : (
        <ul className="grid grid-cols-[minmax(0,1fr)]">
          {shown.map(({ job, match }) => {
            const score = fitPercent(match.score);
            return (
              <li key={job.id}>
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => onOpenJob(job.id)}
                  className="flex w-full min-w-0 items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors duration-150 hover:bg-[var(--jobs-muted-fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                >
                  <span
                    aria-hidden
                    className={cn(
                      'size-1.5 shrink-0 rounded-full bg-current',
                      matchBand(score).tone,
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[length:var(--fs-xs)] font-medium text-ink">
                      {job.title}
                    </span>
                    <span className="block truncate text-[12px] text-ink3">{jobPlace(job)}</span>
                  </span>
                  <span className="shrink-0 text-[12px] tabular-nums text-ink3">{score}%</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {cards.length > shown.length ? (
        <p className="px-2 text-[12px] text-ink3">
          +{cards.length - shown.length} more in this batch
        </p>
      ) : null}
    </aside>
  );
}
