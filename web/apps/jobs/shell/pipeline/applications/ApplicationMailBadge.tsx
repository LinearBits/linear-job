import type { MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { HourglassIcon, MailIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { inboxPath, inboxThreadPath } from '@jobs/jobsPaths';
import type { ApplicationMailSummary } from '@jobs/shell/pipeline/inbox/mailActionsApi';
import { NUDGE_AFTER_DAYS, waitingLabel } from '@jobs/shell/pipeline/inbox/mailUi';
import { daysSince } from '@jobs/lib/format';

const LINK =
  'jobs-tag tabular-nums transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';

/** The badge's own click must not reach the card or row (opening the detail). */
const stop = (event: MouseEvent) => event.stopPropagation();

export type MailBadgeKind = 'unread' | 'waiting' | 'threads';

/** What a role's mail asks for: unread replies, a nudge on silence, or just that mail exists. */
export function mailBadgeKind(
  summary: ApplicationMailSummary | undefined,
  now = Date.now(),
): MailBadgeKind | null {
  if (!summary || summary.threads <= 0) return null;
  if (summary.unread > 0 && summary.latestThreadId) return 'unread';
  if (
    summary.lastDirection === 'outbound' &&
    daysSince(summary.lastMessageAt, now) >= NUDGE_AFTER_DAYS
  ) {
    return 'waiting';
  }
  return 'threads';
}

/**
 * A pipeline card's or table row's mail signal, linking into the inbox: the
 * unread count opens the newest thread; a "Waiting Nd" nudge and the quiet
 * thread count open the inbox filtered to the role.
 */
export function ApplicationMailBadge({
  summary,
  roleLabel,
  className,
}: {
  summary: ApplicationMailSummary | undefined;
  /** "Title at Company", for the link's accessible name. */
  roleLabel: string;
  className?: string;
}) {
  const kind = mailBadgeKind(summary);
  if (!summary || !kind) return null;

  if (kind === 'unread') {
    const n = summary.unread;
    const label = `${n} unread ${n === 1 ? 'message' : 'messages'} about ${roleLabel}`;
    return (
      <Link
        to={inboxThreadPath(summary.latestThreadId)}
        onClick={stop}
        draggable={false}
        aria-label={label}
        title={label}
        data-mail-badge="unread"
        className={cn(LINK, 'font-semibold text-ink', className)}
      >
        <MailIcon className="text-accent" aria-hidden />
        {n > 99 ? '99+' : n}
      </Link>
    );
  }

  if (kind === 'waiting') {
    const text = waitingLabel(summary.lastMessageAt);
    const label = `${text} on a reply about ${roleLabel}`;
    return (
      <Link
        to={inboxPath({ app: summary.applicationId })}
        onClick={stop}
        draggable={false}
        aria-label={label}
        title="You wrote last and have had no reply — a short nudge may help."
        data-mail-badge="waiting"
        className={cn(LINK, className)}
      >
        <HourglassIcon className="text-warn" aria-hidden />
        {text}
      </Link>
    );
  }

  const n = summary.threads;
  const label = `${n} email ${n === 1 ? 'thread' : 'threads'} about ${roleLabel}`;
  return (
    <Link
      to={inboxPath({ app: summary.applicationId })}
      onClick={stop}
      draggable={false}
      aria-label={label}
      title={label}
      data-mail-badge="threads"
      className={cn(LINK, 'text-ink3', className)}
    >
      <MailIcon aria-hidden />
      {n}
    </Link>
  );
}
