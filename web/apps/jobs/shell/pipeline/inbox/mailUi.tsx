import type { ReactNode } from 'react';
import { cn } from '@/lib/utils/cn';
import { hueForName, type JobsHue } from '@jobs/design/jobsHue';
import { MAIL_LABEL_TEXT } from './mailActionsApi';
import './inbox.css';
import { daysSince } from '@jobs/lib/format';

/**
 * Each mail category owns one hue, so a tag reads the same in the folder rail,
 * the list, the reading pane, and on a pipeline card. Bulk mail stays neutral.
 */
export const MAIL_LABEL_HUE: Record<string, JobsHue | undefined> = {
  interview: 'violet',
  offer: 'emerald',
  assessment_invite: 'amber',
  incomplete_application: 'orange',
  recruiter: 'sky',
  application_confirmation: 'teal',
  rejection: 'rose',
  eeo_form: 'indigo',
  newsletter: undefined,
  auto_reply: undefined,
  other: undefined,
};

/** Categories that usually need the candidate to act. */
export const ACTION_MAIL_LABELS = new Set([
  'interview',
  'offer',
  'assessment_invite',
  'incomplete_application',
]);

export function mailLabelText(label: string): string {
  return MAIL_LABEL_TEXT[label] ?? label.replace(/_/g, ' ');
}

/** A coloured category chip; nothing for an unlabeled thread. */
export function MailLabelChip({
  label,
  tagged = false,
  count,
  className,
}: {
  label?: string | undefined;
  /** The candidate set this tag (not the classifier). */
  tagged?: boolean;
  count?: number;
  className?: string;
}) {
  if (!label) return null;
  return (
    <span
      className={cn('mx-chip', className)}
      data-hue={MAIL_LABEL_HUE[label]}
      title={tagged ? 'Tagged by you' : undefined}
    >
      <span aria-hidden className="mx-chip__dot" />
      {mailLabelText(label)}
      {tagged ? <span className="sr-only"> (tagged by you)</span> : null}
      {count != null ? <span className="mx-chip__count">{count}</span> : null}
    </span>
  );
}

function initialsOf(name: string | undefined): string {
  const words = (name ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/@\S*/g, ' ')
    .split(/[\s._-]+/)
    .filter((word) => /[a-z0-9]/i.test(word));
  return words
    .slice(0, 2)
    .map((word) => word.match(/[a-z0-9]/i)?.[0] ?? '')
    .join('')
    .toUpperCase();
}

/** A round monogram tinted by a stable hue per sender; `fallback` when there is no name. */
export function MailAvatar({
  name,
  size = 'md',
  fallback,
  className,
}: {
  name?: string | undefined;
  size?: 'sm' | 'md' | 'lg';
  fallback?: ReactNode;
  className?: string;
}) {
  const initials = initialsOf(name);
  return (
    <span
      aria-hidden
      data-hue={name ? hueForName(name) : undefined}
      className={cn('mx-avatar', `mx-avatar--${size}`, className)}
    >
      {initials || fallback}
    </span>
  );
}

/** "Waiting 3d" once a sent message has had no answer for a day or more. */
export function waitingLabel(lastMessageAt: string | undefined, now = Date.now()): string {
  const days = daysSince(lastMessageAt, now);
  if (days < 1) return 'Sent today';
  return `Waiting ${days}d`;
}

/** Days after which an unanswered sent message is worth a nudge. */
export const NUDGE_AFTER_DAYS = 5;

const IS_MAC =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);

/** The send shortcut's modifier as the keyboard shows it: ⌘ on Apple devices, Ctrl elsewhere. */
export const MOD_KEY_LABEL = IS_MAC ? '⌘' : 'Ctrl';
