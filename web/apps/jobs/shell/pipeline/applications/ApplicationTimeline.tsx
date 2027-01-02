import { useCallback, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  BellRingIcon,
  BookmarkIcon,
  CircleDotIcon,
  FlagIcon,
  MailIcon,
  MessageSquarePlusIcon,
  NotebookPenIcon,
  PackageCheckIcon,
  PhoneIcon,
  SendIcon,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { Skeleton } from '@linearbits/design/components';
import { cn } from '@/lib/utils/cn';
import { listFollowUps, type Application, type FollowUp } from '@jobs/shell/jobs/data/jobsApi';
import {
  addApplicationTimelineEvent,
  listApplicationTimeline,
  type ApplicationEventItem,
} from '@jobs/shell/jobs/data/featuresApi';
import { APPLICATION_STATUSES, statusLabel } from '@jobs/shell/hub/applications/pipelineMeta';

type EntryKind =
  | 'saved'
  | 'applied'
  | 'stage'
  | 'note'
  | 'call'
  | 'outreach'
  | 'email'
  | 'kit'
  | 'milestone'
  | 'follow-up';

interface TimelineEntry {
  key: string;
  at: string;
  label: string;
  detail?: string | undefined;
  kind: EntryKind;
}

const ICONS: Record<EntryKind, LucideIcon> = {
  saved: BookmarkIcon,
  applied: SendIcon,
  stage: CircleDotIcon,
  note: NotebookPenIcon,
  call: PhoneIcon,
  outreach: SendIcon,
  email: MailIcon,
  kit: PackageCheckIcon,
  milestone: FlagIcon,
  'follow-up': BellRingIcon,
};

/** Entries shown before "Show all". */
const COLLAPSED = 8;

/**
 * Notes the server writes with a stage move restate it ("Tracked as Saved",
 * "Moved to No response", and older "Tracked job (applied)" / "Stage moved to
 * no_response"); the entry's label already says that, so the restating part is
 * dropped and only what follows it ("from review") stays.
 */
const AUTO_STAGE_NOTE =
  /^(?:tracked job \([a-z_]*\)|(?:tracked as|updated stage to|stage moved to|moved to) (?:no[ _]response|tentative|saved|applied|interviewing|offer|rejected|withdrawn))(?=$|[\s.,;:·—-])/i;

/** What a stage note adds beyond the move it records ('' when it only restates it). */
export function stageNoteDetail(note: string): string {
  if (!AUTO_STAGE_NOTE.test(note)) return note;
  const rest = note.replace(AUTO_STAGE_NOTE, '').replace(/^[\s.,;:·—-]+/, '');
  return rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : '';
}

function stageName(status: string | undefined): string {
  // "Tentative · review" is a column hint; in a sentence the stage is just Tentative.
  if (status === 'tentative') return 'Tentative';
  const known = APPLICATION_STATUSES.find((candidate) => candidate === status);
  return known ? statusLabel(known) : 'another stage';
}

function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** One logged event as a timeline entry; reminders live in their own section. */
function eventEntry(event: ApplicationEventItem): TimelineEntry | null {
  const note = event.note?.trim() ?? '';
  const base = { key: `event-${event.id}`, at: event.createdAt };
  switch (event.kind) {
    case 'stage_change':
    case 'status_change': {
      const to = stageName(event.toStatus);
      const from = event.fromStatus ? stageName(event.fromStatus) : '';
      const label = !from ? `Tracked as ${to}` : from === to ? to : `Moved to ${to}`;
      const detail = [from && from !== to ? `From ${from}` : '', stageNoteDetail(note)]
        .filter(Boolean)
        .join(' · ');
      return { ...base, kind: 'stage', label, detail: detail || undefined };
    }
    case 'note':
      return { ...base, kind: 'note', label: 'Note', detail: note || undefined };
    case 'call':
      return { ...base, kind: 'call', label: 'Call', detail: note || undefined };
    case 'outreach':
      return { ...base, kind: 'outreach', label: 'Outreach', detail: note || undefined };
    case 'email':
      return { ...base, kind: 'email', label: 'Email', detail: note || undefined };
    case 'kit_built':
      return { ...base, kind: 'kit', label: 'Application kit built', detail: note || undefined };
    case 'milestone':
      return { ...base, kind: 'milestone', label: 'Milestone', detail: note || undefined };
    default:
      return null;
  }
}

/**
 * Everything that happened to one application, newest first: the stage moves
 * the server logged, notes and calls logged here, and contact follow-ups.
 * Rows tracked before stage moves were logged (and guest rows) fall back to
 * what the row itself records: when it was saved and applied.
 */
export function timelineEntries(
  app: Application,
  followUps: readonly FollowUp[],
  events: readonly ApplicationEventItem[] = [],
): TimelineEntry[] {
  const logged = events.map(eventEntry).filter((entry): entry is TimelineEntry => entry !== null);
  const entries: TimelineEntry[] = [...logged];
  // The log may start partway (a role tracked before moves were logged, then
  // closed by a lifecycle rule): the row's own dates fill what it does not cover.
  const stageEvents = events.filter(
    (event) => event.kind === 'stage_change' || event.kind === 'status_change',
  );
  const loggedTracking = stageEvents.some((event) => !event.fromStatus);
  const loggedApplied = stageEvents.some((event) => event.toStatus === 'applied');
  if (!loggedTracking) {
    entries.push({ key: 'saved', at: app.createdAt, label: 'Saved', kind: 'saved' });
  }
  if (app.appliedAt && !loggedApplied) {
    entries.push({ key: 'applied', at: app.appliedAt, label: 'Applied', kind: 'applied' });
  }
  const latestMove = [...stageEvents].sort(
    (a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0),
  )[0];
  const stageKnown = latestMove
    ? latestMove.toStatus === app.status
    : app.status === 'saved' || app.status === 'applied';
  if (!stageKnown) {
    entries.push({
      key: 'status',
      at: app.updatedAt,
      label: `Now ${stageName(app.status).toLowerCase()}`,
      kind: 'stage',
    });
  }
  for (const followUp of followUps) {
    if (followUp.applicationId !== app.id) continue;
    entries.push({
      key: `follow-up-${followUp.id}`,
      at: followUp.followUpAt,
      label: `Follow up with ${followUp.contactName.trim() || followUp.companyName.trim() || 'a contact'}`,
      detail: followUp.summary,
      kind: 'follow-up',
    });
  }
  // Server and guest rows mix ISO spellings (offsets, milliseconds); compare instants.
  return entries.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
}

const EMPTY_FOLLOW_UPS: FollowUp[] = [];
const EMPTY_EVENTS: ApplicationEventItem[] = [];

/** Keyed by the application id where it is rendered, so nothing carries over between roles. */
export function ApplicationTimeline({
  app,
  signedIn,
  canWrite = false,
  refreshKey,
}: {
  app: Application;
  signedIn: boolean;
  canWrite?: boolean;
  refreshKey: number;
}) {
  const runtime = useAppRuntime();
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState('');
  const [logging, setLogging] = useState(false);
  const [logError, setLogError] = useState<string | null>(null);

  // A stage move writes its history row on the server; reload once it has (updatedAt moves).
  const eventsQuery = useQuery(
    {
      queryKey: [
        'jobs',
        'application-timeline-events',
        app.id,
        app.status,
        app.updatedAt,
        refreshKey,
      ],
      queryFn: () => listApplicationTimeline(app.id),
      enabled: signedIn,
      staleTime: 0,
      placeholderData: (previous, previousQuery) =>
        previousQuery?.queryKey[2] === app.id ? previous : undefined,
    },
    runtime.queryClient,
  );
  const followUpsQuery = useQuery(
    {
      queryKey: [
        'jobs',
        'application-timeline-follow-ups',
        app.id,
        app.status,
        app.updatedAt,
        refreshKey,
      ],
      queryFn: () => listFollowUps(app.id, { requireFresh: true }),
      enabled: signedIn,
      staleTime: 0,
      placeholderData: (previous, previousQuery) =>
        previousQuery?.queryKey[2] === app.id ? previous : undefined,
    },
    runtime.queryClient,
  );
  const events = signedIn ? (eventsQuery.data ?? EMPTY_EVENTS) : EMPTY_EVENTS;
  const followUps = signedIn ? (followUpsQuery.data ?? EMPTY_FOLLOW_UPS) : EMPTY_FOLLOW_UPS;
  const state: 'loading' | 'ready' | 'error' = !signedIn
    ? 'ready'
    : eventsQuery.data !== undefined
      ? 'ready'
      : eventsQuery.isError
        ? 'error'
        : 'loading';
  const refetchEvents = eventsQuery.refetch;
  const refetchFollowUps = followUpsQuery.refetch;
  const reloadTimeline = useCallback(() => {
    void refetchEvents();
    void refetchFollowUps();
  }, [refetchEvents, refetchFollowUps]);

  const entries = useMemo(() => timelineEntries(app, followUps, events), [app, followUps, events]);
  const shown = expanded ? entries : entries.slice(0, COLLAPSED);
  const now = Date.now();

  const logUpdate = useCallback(async () => {
    const note = draft.trim();
    if (!note || logging) return;
    setLogging(true);
    setLogError(null);
    const result = await addApplicationTimelineEvent(app.id, { kind: 'note', note });
    setLogging(false);
    if (!result.ok) {
      setLogError(result.error || 'Could not log that. Try again.');
      return;
    }
    setDraft('');
    reloadTimeline();
  }, [app.id, draft, logging, reloadTimeline]);

  return (
    <div className="grid gap-3">
      {signedIn && canWrite ? (
        <form
          className="flex gap-2"
          aria-label="Log an update"
          onSubmit={(event) => {
            event.preventDefault();
            void logUpdate();
          }}
        >
          <input
            id={`timeline-update-${app.id}`}
            name="timelineUpdate"
            type="text"
            value={draft}
            maxLength={2000}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Log a call, a reply, or a note…"
            aria-label="Timeline update"
            className="h-9 min-w-0 flex-1 rounded-theme border border-edge bg-panel px-2.5 text-[length:var(--fs-xs)] text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]"
          />
          <Button type="submit" size="sm" loading={logging} disabled={!draft.trim()}>
            <MessageSquarePlusIcon className="h-3.5 w-3.5" aria-hidden />
            Log
          </Button>
        </form>
      ) : null}
      {logError ? (
        <p role="alert" className="text-[length:var(--fs-xs)] text-bad">
          {logError}
        </p>
      ) : null}
      {state === 'loading' && events.length === 0 ? (
        <div role="status" aria-label="Loading timeline" className="grid gap-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-2/3" />
        </div>
      ) : (
        <>
          {state !== 'error' && signedIn && followUpsQuery.isError ? (
            <div role="alert" className="flex items-center justify-between gap-3">
              <p className="text-[length:var(--fs-xs)] text-ink3">
                Contact follow-ups did not load, so they may be missing here.
              </p>
              <Button size="xs" onClick={reloadTimeline}>
                Retry
              </Button>
            </div>
          ) : null}
          {state === 'error' ? (
            <div role="alert" className="flex items-center justify-between gap-3">
              <p className="text-[length:var(--fs-xs)] text-ink3">
                The full history did not load. Showing what this card records.
              </p>
              <Button size="xs" onClick={reloadTimeline}>
                Retry
              </Button>
            </div>
          ) : null}
          <ol className="grid" aria-label="Application timeline">
            {shown.map((entry) => {
              const Icon = ICONS[entry.kind];
              const upcoming = entry.kind === 'follow-up' && Date.parse(entry.at) > now;
              return (
                <li
                  key={entry.key}
                  className="relative flex gap-3 pb-3 last:pb-0 [&:not(:last-child)]:before:absolute [&:not(:last-child)]:before:bottom-0 [&:not(:last-child)]:before:start-3 [&:not(:last-child)]:before:top-7 [&:not(:last-child)]:before:w-px [&:not(:last-child)]:before:bg-edge"
                >
                  <span
                    className={cn(
                      'mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full border bg-panel',
                      upcoming
                        ? 'border-edge2 text-ink'
                        : 'border-[var(--jobs-hairline)] text-ink3',
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[length:var(--fs-sm)] font-medium text-ink">
                      {entry.label}
                      {upcoming ? <span className="jobs-tag ms-2">Upcoming</span> : null}
                    </p>
                    {entry.detail ? (
                      <p className="whitespace-pre-line break-words text-[length:var(--fs-xs)] text-ink2">
                        {entry.detail}
                      </p>
                    ) : null}
                    <p className="text-[length:var(--fs-xs)] tabular-nums text-ink3">
                      <time dateTime={entry.at}>{formatWhen(entry.at)}</time>
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
          {entries.length > COLLAPSED ? (
            <Button
              size="xs"
              variant="quiet"
              className="justify-self-start"
              aria-expanded={expanded}
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? 'Show fewer' : `Show all ${entries.length}`}
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
}
