import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';

const DAY_MS = 24 * 60 * 60 * 1000;
export const FOLLOW_UP_AFTER_DAYS = 7;
const STALE_AFTER_DAYS = 14;
/** Assumed length of an interview whose invite gives only a start time. */
const DEFAULT_INTERVIEW_MS = 90 * 60_000;

/**
 * How long an open Applied or Interviewing entry has gone without a pipeline
 * move. Never `updatedAt`: editing notes or drafting a follow-up is not news
 * from the employer.
 */
function quietFor(app: Application, now: number): number | null {
  if (app.status !== 'applied' && app.status !== 'interviewing') return null;
  const last = Date.parse(app.pipelineActivityAt ?? app.appliedAt ?? app.createdAt);
  return Number.isFinite(last) ? now - last : null;
}

/** Applied or Interviewing, and nothing has moved for a week: the nudge to chase it. */
export function needsFollowUp(app: Application, now = Date.now()): boolean {
  const quiet = quietFor(app, now);
  return quiet !== null && quiet >= FOLLOW_UP_AFTER_DAYS * DAY_MS;
}

/** Applied or Interviewing, and nothing has moved for two weeks. */
export function isStaleApplication(app: Application, now = Date.now()): boolean {
  const quiet = quietFor(app, now);
  return quiet !== null && quiet >= STALE_AFTER_DAYS * DAY_MS;
}

/** When an interview ends: its stated end, else a default slot after it starts. */
export function interviewEndsAt(event: {
  startsAt?: string | undefined;
  endsAt?: string | undefined;
}): number {
  const start = Date.parse(event.startsAt ?? '');
  const end = Date.parse(event.endsAt ?? '');
  if (Number.isFinite(end) && (!Number.isFinite(start) || end > start)) return end;
  return Number.isFinite(start) ? start + DEFAULT_INTERVIEW_MS : Number.NaN;
}

/** The soonest interview still ahead (or under way) for each application. */
export function nextInterviewByApplication(
  events: readonly InterviewEvent[],
  now = Date.now(),
): Map<string, InterviewEvent> {
  const next = new Map<string, InterviewEvent>();
  for (const event of events) {
    if (!event.applicationId || !event.startsAt) continue;
    if (event.status === 'dismissed' || event.status === 'completed') continue;
    const start = Date.parse(event.startsAt);
    if (!Number.isFinite(start) || !(interviewEndsAt(event) > now)) continue;
    const current = next.get(event.applicationId);
    if (!current || start < Date.parse(current.startsAt ?? '')) {
      next.set(event.applicationId, event);
    }
  }
  return next;
}

/** "Nov 18, 3:00 PM": a short local date and time for a pill. */
export function interviewWhen(iso: string | undefined): string {
  const date = new Date(iso ?? '');
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

/** Calendar days a follow-up is past due: 0 when it falls due today or later. */
export function followUpOverdueDays(at: number, now = Date.now()): number {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  if (at >= today.getTime()) return 0;
  const due = new Date(at);
  due.setHours(0, 0, 0, 0);
  // Midnight to midnight, rounded: a day across a daylight-saving change runs 23 or 25 hours.
  return Math.round((today.getTime() - due.getTime()) / DAY_MS);
}

/** "Due today", "Overdue since yesterday", "3 days overdue": a contact follow-up's urgency. */
export function followUpDue(iso: string, now = Date.now()): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return 'Due';
  const days = followUpOverdueDays(at, now);
  if (days === 0) return at > now ? `Due ${interviewWhen(iso)}` : 'Due today';
  return days <= 1 ? 'Overdue since yesterday' : `${days} days overdue`;
}
