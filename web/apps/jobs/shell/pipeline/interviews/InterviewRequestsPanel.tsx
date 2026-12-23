import { useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDownIcon, InboxIcon, XIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@linearbits/shared/ui/formControls';
import { Skeleton } from '@linearbits/design/components';
import { cn } from '@/lib/utils/cn';
import { useToast } from '@linearbits/shared/ui/toast';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { useInterviewEvents, type InterviewEventAction } from './interviewEventsStore';
import { InterviewRequestCard, interviewPhase } from './InterviewRequestCard';
import '../playCards.css';

export { interviewCountdown, interviewZoneTime } from './InterviewRequestCard';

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
                <XIcon className="h-3.5 w-3.5" aria-hidden />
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
                  <InboxIcon className="h-3.5 w-3.5" aria-hidden />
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
              tabIndex={0}
              type="button"
              aria-expanded={showPast}
              aria-controls={showPast ? `${baseId}-past` : undefined}
              onClick={() => setShowPast((value) => !value)}
              className="inline-flex min-h-9 items-center gap-1.5 self-start rounded-md px-1 text-[length:var(--fs-xs)] font-semibold text-ink2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow,var(--accent))]"
            >
              <ChevronDownIcon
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
