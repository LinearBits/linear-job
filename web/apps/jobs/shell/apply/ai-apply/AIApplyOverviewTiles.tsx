import { useId, type ReactNode } from 'react';
import { CircleAlert } from 'lucide-react';
import { CREDIT_PLANS_HREF } from '@jobs/shell/hub/shared/creditsRefill';
import type { AIApplyOverview } from './aiApplyApi';

/** Staff and unlimited plans report a sentinel balance far above any monthly grant. */
const UNLIMITED_CREDITS = 100000;

const compact = new Intl.NumberFormat(undefined, {
  notation: 'compact',
  maximumFractionDigits: 1,
});

/** 1,284 stays whole; 12,900 reads 12.9K. */
function compactCount(value: number): string {
  return value < 10000 ? value.toLocaleString() : compact.format(value);
}

function StatTile({
  label,
  value,
  note,
  onClick,
  actionLabel,
}: {
  label: string;
  value: string;
  note: ReactNode;
  onClick?: (() => void) | undefined;
  /** The button's name when the tile opens something; the label and value follow it. */
  actionLabel?: string;
}) {
  // The name says what the tile is; the note (e.g. "1 needs you") is read after it.
  const noteId = useId();
  const body = (
    <>
      <span className="jobs-ai-stat__label">{label}</span>
      <span className="jobs-ai-stat__value">{value}</span>
      <span id={noteId} className="jobs-ai-stat__note">
        {note}
      </span>
    </>
  );
  if (onClick) {
    return (
      <button
        type="button"
        className="jobs-ai-stat"
        onClick={onClick}
        aria-label={`${actionLabel ?? label}: ${value}`}
        aria-describedby={noteId}
      >
        {body}
      </button>
    );
  }
  return (
    <div
      role="group"
      aria-label={`${label}: ${value}`}
      aria-describedby={noteId}
      className="jobs-ai-stat"
    >
      {body}
    </div>
  );
}

/**
 * The AI Apply dashboard's numbers beside the status card: what has been sent,
 * what is still moving (and how much of it waits on the candidate), and the
 * credits left to send more.
 */
export function AIApplyOverviewTiles({
  overview,
  activeTotal,
  onOpenSubmitted,
  onOpenInProgress,
}: {
  overview: AIApplyOverview;
  /** Queued, running and needs-you runs on the account. */
  activeTotal: number;
  onOpenSubmitted: () => void;
  onOpenInProgress: () => void;
}) {
  const { counts, credits, pacing } = overview;
  const submitted = counts.submitted ?? 0;
  const needsYou = counts.needs_user ?? 0;
  const balance = credits.balance;
  const unlimited = balance != null && balance >= UNLIMITED_CREDITS;
  const startedToday = pacing?.usedTodayTotal ?? null;
  return (
    <>
      <StatTile
        label="Applications submitted"
        actionLabel="Open submitted applications"
        value={compactCount(submitted)}
        note={
          startedToday != null && startedToday > 0
            ? `${compactCount(startedToday)} started today`
            : 'Every one has a receipt'
        }
        onClick={onOpenSubmitted}
      />
      <StatTile
        label="In progress"
        actionLabel="Show applications in progress"
        value={compactCount(activeTotal)}
        note={
          needsYou > 0 ? (
            <>
              <CircleAlert className="size-3.5 shrink-0 text-warn" aria-hidden />
              <span>{needsYou === 1 ? '1 needs you' : `${compactCount(needsYou)} need you`}</span>
            </>
          ) : (
            'Nothing waiting on you'
          )
        }
        onClick={onOpenInProgress}
      />
      <StatTile
        label="Credits left"
        value={balance == null ? '—' : unlimited ? 'Unlimited' : compactCount(balance)}
        note={
          unlimited || balance == null ? (
            credits.monthly > 0 ? (
              `${compactCount(credits.monthly)} a month`
            ) : (
              'One credit per application'
            )
          ) : (
            <>
              <span>One per application ·</span>
              <a
                href={CREDIT_PLANS_HREF}
                className="font-medium text-ink2 underline-offset-2 hover:text-ink hover:underline"
              >
                Get more
              </a>
            </>
          )
        }
      />
    </>
  );
}
