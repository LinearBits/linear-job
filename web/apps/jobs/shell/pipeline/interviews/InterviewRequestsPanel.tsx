import { useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  CalendarClock,
  CalendarPlus,
  Check,
  CheckSquare,
  ChevronDown,
  ExternalLink,
  Inbox,
  Mail,
  MapPin,
  RotateCcw,
  UserRound,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@linearbits/shared/ui/formControls';
import { Skeleton } from '@linearbits/design/components';
import { MlBadge } from '@linearbits/design/components/MlBadge';
import { cn } from '@/lib/utils/cn';
import { useToast } from '@linearbits/shared/ui/toast';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { inboxThreadPath, JOBS_PATHS } from '@jobs/jobsPaths';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { interviewEndsAt } from '../applications/trackerSignals';
import { downloadInterviewIcs } from './interviewIcs';
import { useInterviewEvents, type InterviewEventAction } from './interviewEventsStore';
import '../playCards.css';

const DAY_MS = 24 * 60 * 60 * 1000;

/** "Wednesday, November 18 at 3:00 PM PST": the zone matters for remote interviews. */
function formatSlot(value: string, now = new Date()): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' as const }),
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(date);
}

function viewerTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * The same start in the interview's own time zone ("9:30 PM PST"), when that
 * zone's clock reads differently from the viewer's: an onsite in another city or
 * a recruiter writing from one. Adds the weekday when it is another day there.
 * Null for an unknown zone or one that matches the viewer's.
 */
export function interviewZoneTime(
  startsAt: string | undefined,
  timeZone: string | undefined,
  viewerZone: string = viewerTimeZone(),
): string | null {
  if (!startsAt || !timeZone?.trim()) return null;
  const date = new Date(startsAt);
  if (Number.isNaN(date.getTime())) return null;
  const wall = (zone: string) =>
    new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(date);
  let theirs: string;
  let mine: string;
  try {
    theirs = wall(timeZone.trim());
    mine = wall(viewerZone);
  } catch {
    return null;
  }
  if (theirs === mine) return null;
  const sameDay = theirs.slice(0, 10) === mine.slice(0, 10);
  return new Intl.DateTimeFormat(undefined, {
    timeZone: timeZone.trim(),
    ...(sameDay ? {} : { weekday: 'short' as const }),
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(date);
}

/** The calendar-page tile beside a request: month over day, or a clock while no time is set. */
function DateTile({ value }: { value: string | undefined }) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) {
    return (
      <span
        aria-hidden
        className="grid h-11 w-11 shrink-0 place-items-center self-start rounded-lg bg-[var(--jobs-muted-fill)] text-ink3"
      >
        <CalendarClock className="h-4 w-4" />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className="grid w-11 shrink-0 self-start overflow-hidden rounded-lg border border-[var(--jobs-hairline)] bg-panel text-center"
    >
      <span className="border-b border-[var(--jobs-hairline)] py-0.5 text-[11px] font-medium text-ink3">
        {new Intl.DateTimeFormat(undefined, { month: 'short' }).format(date)}
      </span>
      <span className="py-1 text-[17px] font-semibold leading-none tabular-nums text-ink">
        {date.getDate()}
      </span>
    </span>
  );
}

function schedulingDestination(value: string | undefined): { href: string; host: string } | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:') return null;
    return { href: parsed.toString(), host: parsed.host.replace(/^www\./, '') };
  } catch {
    return null;
  }
}

const PREP_CHECKLIST = [
  'Research company & team',
  'Review matched résumé',
  'Prepare 2–3 questions',
  'Test mic, camera & link',
] as const;

/** "In 45m", "In 3h", "Tomorrow", "In 4d": hours today, then calendar days. */
export function interviewCountdown(startsAt: string | undefined, now = Date.now()): string | null {
  if (!startsAt) return null;
  const start = Date.parse(startsAt);
  const diffMs = start - now;
  if (!Number.isFinite(diffMs) || diffMs <= 0) return null;
  const minutes = Math.round(diffMs / 60_000);
  if (minutes < 60) return `In ${Math.max(1, minutes)}m`;
  const startDay = new Date(start).setHours(0, 0, 0, 0);
  const today = new Date(now).setHours(0, 0, 0, 0);
  const days = Math.round((startDay - today) / DAY_MS);
  if (days <= 0) return `In ${Math.floor(minutes / 60)}h`;
  if (days === 1) return 'Tomorrow';
  return `In ${days}d`;
}

type Phase = 'reply' | 'upcoming' | 'live' | 'past' | 'done';

/**
 * Where an event sits on the page. A call with no end time stays "live" for a
 * default slot after it starts instead of flipping to past the second it begins.
 */
function interviewPhase(event: InterviewEvent, now = Date.now()): Phase | null {
  if (event.status === 'dismissed') return null;
  if (event.status === 'action_required') return 'reply';
  const start = Date.parse(event.startsAt ?? '');
  if (event.status === 'completed') return Number.isFinite(start) ? 'done' : null;
  if (!Number.isFinite(start)) return 'reply';
  const end = interviewEndsAt(event);
  if (Number.isFinite(end) && end < now) return 'past';
  return start <= now ? 'live' : 'upcoming';
}

export interface InterviewGroups {
  reply: InterviewEvent[];
  upcoming: InterviewEvent[];
  past: InterviewEvent[];
}

/** Needs a reply (newest first), upcoming (soonest first), past (latest first). */
export function groupInterviews(
  events: readonly InterviewEvent[],
  now = Date.now(),
): InterviewGroups {
  const groups: InterviewGroups = { reply: [], upcoming: [], past: [] };
  for (const event of events) {
    const phase = interviewPhase(event, now);
    if (phase === 'reply') groups.reply.push(event);
    else if (phase === 'upcoming' || phase === 'live') groups.upcoming.push(event);
    else if (phase === 'past' || phase === 'done') groups.past.push(event);
  }
  const start = (e: InterviewEvent) => Date.parse(e.startsAt ?? '') || 0;
  groups.reply.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  groups.upcoming.sort((a, b) => start(a) - start(b));
  groups.past.sort((a, b) => start(b) - start(a));
  return groups;
}

function InterviewRequestCard({
  event,
  phase,
  lead,
  busy,
  onAction,
}: {
  event: InterviewEvent;
  phase: Phase;
  /** The one card whose join or scheduling link is the page's primary action. */
  lead: boolean;
  busy: boolean;
  onAction: (event: InterviewEvent, action: InterviewEventAction) => Promise<void>;
}) {
  const firstParty = event.source === 'first_party' || event.sourceMessageId === 0;
  const scheduled = phase !== 'reply';
  const ended = phase === 'past' || phase === 'done';
  const countdown = ended ? null : interviewCountdown(event.startsAt);
  const destination = ended ? null : schedulingDestination(event.actionUrl);
  const theirTime = interviewZoneTime(event.startsAt, event.timezone);
  const { prefs, toggleInterviewCheckItem } = useJobsUiPrefs();
  const checked = prefs.interviewChecklists[event.id] ?? [];
  const status: { label: string; dot: string } =
    phase === 'done'
      ? { label: 'Done', dot: 'jobs-dot--neutral' }
      : phase === 'past'
        ? { label: 'Took place', dot: 'jobs-dot--neutral' }
        : phase === 'live'
          ? { label: 'Happening now', dot: 'jobs-dot--good' }
          : phase === 'reply'
            ? { label: 'Pick a time', dot: 'jobs-dot--warn' }
            : firstParty
              ? { label: 'Employer scheduled', dot: 'jobs-dot--good' }
              : { label: 'Scheduled from email', dot: 'jobs-dot--good' };
  const hasMenu = (scheduled && !ended) || Boolean(event.threadId) || !firstParty;
  const primaryLabel = destination
    ? phase === 'reply'
      ? `Schedule on ${destination.host}`
      : `Join on ${destination.host}`
    : '';

  return (
    <article
      className={cn(
        'jobs-card flex min-w-0 flex-col gap-2.5 p-3 sm:flex-row sm:items-start',
        ended && 'opacity-90',
      )}
    >
      <div className="flex min-w-0 flex-1 gap-3">
        <DateTile value={scheduled ? event.startsAt : undefined} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={cn('jobs-tag', ended && 'text-ink3')}>
              <span className={cn('jobs-dot', status.dot)} aria-hidden />
              {status.label}
            </span>
            {countdown ? <span className="jobs-tag tabular-nums">{countdown}</span> : null}
            {!firstParty && !ended ? (
              // The model's confidence is a tooltip, not a line of copy on every card.
              <span className="inline-flex items-center">
                <span className="sr-only">
                  {event.confidence}% sure this is an interview request
                </span>
                <MlBadge
                  title={`Found in your mail: ${event.confidence}% sure this is an interview request. An estimate, not a fact.`}
                />
              </span>
            ) : null}
          </div>
          <h4 className="mt-1.5 text-sm font-semibold leading-snug tracking-[-0.01em] text-ink">
            {event.title}
          </h4>
          {event.summary && !ended ? (
            <p className="mt-0.5 line-clamp-2 text-[length:var(--fs-xs)] leading-5 text-ink2">
              {event.summary}
            </p>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[length:var(--fs-xs)] text-ink3">
            {event.startsAt ? (
              <span className="inline-flex flex-wrap items-center gap-x-1.5 font-medium text-ink2">
                <CalendarClock className="h-3.5 w-3.5 text-ink3" aria-hidden />
                <time dateTime={event.startsAt} className="tabular-nums">
                  {formatSlot(event.startsAt)}
                </time>
                {theirTime ? (
                  <span className="font-normal text-ink3">({theirTime} their time)</span>
                ) : null}
              </span>
            ) : null}
            {event.location ? (
              <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span className="truncate">{event.location}</span>
              </span>
            ) : null}
            {event.counterpart ? (
              <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
                <UserRound className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span className="truncate">{event.counterpart}</span>
              </span>
            ) : null}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:max-w-72 sm:justify-end">
        {!ended ? (
          // The checklist is a popover: ticking a step never pushes the list down.
          <FilterDropdown
            label="Prep"
            value={`Prep ${checked.length}/${PREP_CHECKLIST.length}`}
            active={checked.length === PREP_CHECKLIST.length}
            icon={CheckSquare}
            variant="quiet"
            align="end"
            width={248}
            ariaLabel={`Prep checklist (${checked.length}/${PREP_CHECKLIST.length}) for ${event.title}`}
            panelAriaLabel="Prep checklist"
          >
            {() => (
              <ul className="grid gap-0.5 p-2">
                {PREP_CHECKLIST.map((item, idx) => {
                  const key = `step-${idx}`;
                  const done = checked.includes(key);
                  return (
                    <li key={key}>
                      <label className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-1.5 text-[length:var(--fs-xs)] text-ink2 hover:bg-[var(--jobs-muted-fill)]">
                        <input
                          type="checkbox"
                          checked={done}
                          onChange={() => toggleInterviewCheckItem(event.id, key)}
                          className="size-4 rounded border-edge accent-[var(--jobs-green-ink,var(--accent))]"
                        />
                        <span className={done ? 'text-ink3 line-through' : undefined}>{item}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </FilterDropdown>
        ) : null}
        {destination ? (
          <Button asChild variant={lead ? 'primary' : 'ghost'} size="xs">
            <a href={destination.href} target="_blank" rel="noreferrer noopener">
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              {primaryLabel}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </Button>
        ) : null}
        {!firstParty && (phase === 'reply' || phase === 'past') ? (
          <Button
            variant="quiet"
            size="xs"
            loading={busy}
            onClick={() => void onAction(event, 'complete')}
          >
            {busy ? null : <Check className="h-3.5 w-3.5" aria-hidden />}
            {phase === 'reply' ? 'Mark handled' : 'Mark done'}
          </Button>
        ) : null}
        {hasMenu ? (
          <MoreMenu iconOnly label={`More actions: ${event.title}`} width={248}>
            {(close) => (
              <>
                {scheduled && !ended ? (
                  <MenuItem
                    icon={CalendarPlus}
                    label="Add to calendar"
                    hint="Download an .ics file"
                    close={close}
                    onClick={() => downloadInterviewIcs(event)}
                  />
                ) : null}
                {event.threadId ? (
                  <MenuItem
                    icon={Mail}
                    label={firstParty ? 'Open conversation' : 'Open email'}
                    hint="In your inbox"
                    to={inboxThreadPath(event.threadId)}
                    close={close}
                  />
                ) : null}
                {!firstParty && (phase === 'upcoming' || phase === 'live') ? (
                  <MenuItem
                    icon={Check}
                    label="Mark done"
                    hint="Moves it to Past"
                    disabled={busy}
                    close={close}
                    onClick={() => void onAction(event, 'complete')}
                  />
                ) : null}
                {!firstParty && phase === 'done' ? (
                  <MenuItem
                    icon={RotateCcw}
                    label="Move back to open"
                    hint={
                      event.startsAt
                        ? 'Back with your scheduled interviews'
                        : 'Back to awaiting a reply'
                    }
                    disabled={busy}
                    close={close}
                    onClick={() => void onAction(event, 'reopen')}
                  />
                ) : null}
                {!firstParty && !ended ? (
                  <MenuItem
                    icon={X}
                    label="Dismiss"
                    hint="Not an interview request"
                    disabled={busy}
                    close={close}
                    onClick={() => void onAction(event, 'dismiss')}
                  />
                ) : null}
              </>
            )}
          </MoreMenu>
        ) : null}
      </div>
    </article>
  );
}

function Group({
  id,
  title,
  count,
  children,
}: {
  id: string;
  title: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="grid min-w-0 gap-2">
      <h3
        id={id}
        className="flex items-center gap-1.5 px-0.5 text-[length:var(--fs-xs)] font-semibold text-ink2"
      >
        {title}
        <span className="font-normal tabular-nums text-ink3">{count}</span>
      </h3>
      {children}
    </section>
  );
}

const ACTION_DONE: Record<InterviewEventAction, (event: InterviewEvent) => string> = {
  complete: (event) =>
    event.status === 'action_required'
      ? `Marked “${event.title}” handled.`
      : `Marked “${event.title}” done.`,
  dismiss: (event) => `Dismissed “${event.title}”.`,
  reopen: (event) => `Moved “${event.title}” back to open.`,
};

export function InterviewRequestsPanel() {
  const { events, loading, error, reload, act } = useInterviewEvents();
  const { push: toast } = useToast();
  const baseId = useId();
  // Per card: acting on one request must not swallow a tap on another.
  const busyRef = useRef(new Set<string>());
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set());
  const [actionError, setActionError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [showPast, setShowPast] = useState(false);

  const groups = useMemo(() => groupInterviews(events ?? []), [events]);
  const leadId = groups.reply[0]?.id ?? groups.upcoming[0]?.id ?? null;

  const handleAction = async (event: InterviewEvent, action: InterviewEventAction) => {
    if (busyRef.current.has(event.id)) return;
    busyRef.current.add(event.id);
    setBusyIds(new Set(busyRef.current));
    setActionError(null);
    try {
      await act(event, action);
      const message = ACTION_DONE[action](event);
      setAnnouncement(message);
      if (action !== 'reopen') {
        toast(message, 'info', {
          label: 'Undo',
          onClick: () => {
            void act(event, 'reopen').then(
              () => setAnnouncement(ACTION_DONE.reopen(event)),
              (err: unknown) =>
                setActionError(err instanceof Error ? err.message : 'Could not undo that.'),
            );
          },
        });
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not update that interview.');
    } finally {
      busyRef.current.delete(event.id);
      setBusyIds(new Set(busyRef.current));
    }
  };

  const card = (event: InterviewEvent) => (
    <InterviewRequestCard
      key={event.id}
      event={event}
      phase={interviewPhase(event) ?? 'reply'}
      lead={event.id === leadId}
      busy={busyIds.has(event.id)}
      onAction={handleAction}
    />
  );

  const open = groups.reply.length + groups.upcoming.length;
  const problem = error ?? actionError;
  let content: ReactNode;
  if (loading && events === null) {
    content = (
      <div className="grid gap-2" role="status" aria-label="Loading your interviews">
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-28 w-full" />
      </div>
    );
  } else {
    content = (
      <div className="grid gap-3">
        {problem ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-md bg-[var(--jobs-muted-fill)] px-3 py-2 text-[13px] text-ink"
          >
            <span className="flex min-w-0 items-center gap-2">
              <span aria-hidden className="jobs-dot jobs-dot--bad" />
              {problem}
            </span>
            {error ? (
              <Button variant="quiet" size="xs" loading={loading} onClick={() => void reload()}>
                Retry
              </Button>
            ) : (
              <Button
                variant="quiet"
                size="xs"
                aria-label="Dismiss this message"
                onClick={() => setActionError(null)}
              >
                <X className="h-3.5 w-3.5" aria-hidden />
              </Button>
            )}
          </div>
        ) : null}
        {open === 0 && !error ? (
          <JobsEmptyState
            inline
            art="calendar"
            title="No interviews coming up"
            hint="Interview invitations that reach your apply address, and interviews employers schedule with you, show up here."
            actions={
              <Button asChild size="sm">
                <Link to={JOBS_PATHS.inbox}>
                  <Inbox className="h-3.5 w-3.5" aria-hidden />
                  Open inbox
                </Link>
              </Button>
            }
          />
        ) : null}
        {groups.reply.length ? (
          <Group id={`${baseId}-reply`} title="Needs a time" count={groups.reply.length}>
            {groups.reply.map(card)}
          </Group>
        ) : null}
        {groups.upcoming.length ? (
          <Group id={`${baseId}-upcoming`} title="Upcoming" count={groups.upcoming.length}>
            {groups.upcoming.map(card)}
          </Group>
        ) : null}
        {groups.past.length ? (
          <div className="grid gap-2">
            <button
              type="button"
              aria-expanded={showPast}
              aria-controls={showPast ? `${baseId}-past` : undefined}
              onClick={() => setShowPast((value) => !value)}
              className="inline-flex min-h-9 items-center gap-1.5 self-start rounded-md px-1 text-[length:var(--fs-xs)] font-semibold text-ink2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow,var(--accent))]"
            >
              <ChevronDown
                className={cn('h-3.5 w-3.5 transition-transform', !showPast && '-rotate-90')}
                aria-hidden
              />
              {showPast ? 'Hide past interviews' : 'Past interviews'}
              <span className="font-normal tabular-nums text-ink3">{groups.past.length}</span>
            </button>
            {showPast ? (
              <section id={`${baseId}-past`} aria-label="Past interviews" className="grid gap-2">
                {groups.past.map(card)}
              </section>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  // One live region across every state, so the last request handled is still announced.
  return (
    <>
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {content}
    </>
  );
}
