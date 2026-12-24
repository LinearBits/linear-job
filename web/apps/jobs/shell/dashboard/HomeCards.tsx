import type { HomeDiscoverData } from './useHomeDiscover';
import { Link } from 'react-router-dom';
import {
  ArrowRightIcon,
  BellRingIcon,
  CalendarClockIcon,
  HourglassIcon,
  InboxIcon,
  MessageSquareReplyIcon,
  SendIcon,
  XIcon,
  ZapIcon,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useFeatureGate } from '@/platform/config/useSiteConfigFeatures';
import { Skeleton } from '@linearbits/design/components';
import { JobsStatPills, type JobsStat } from '@jobs/design/components/JobsCommandRow';
import { companyPath, JOBS_PATHS, inboxPath, inboxThreadPath } from '@jobs/jobsPaths';
import { formatMediumDateTime } from '@jobs/lib/format/formatDate';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { useSchedulingAvailable } from '@jobs/shell/pipeline/useSchedulingAvailable';
import type { InterviewEvent } from '@jobs/lib/types/jobTypes';
import { displayResumeTitle } from '@jobs/shell/resumes/library/resumeSummary';
import type { HomeAction, ResumeReadiness } from './jobsHomeModel';
import type { ResumeTile, Tile } from './useJobsHomeData';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import {
  ActionLink,
  cardLinkClass,
  CompactPrompt,
  HomeCard,
  metaClass,
  rowLinkClass,
  RowMark,
  TileBody,
} from './HomeCardParts';
import { quietButtonClass } from './WeeklyGoal';

const ACTION_ICONS: Readonly<Record<string, LucideIcon>> = {
  'interview-soon': CalendarClockIcon,
  'interview-reply': MessageSquareReplyIcon,
  unread: InboxIcon,
  'awaiting-replies': HourglassIcon,
  'alert-matches': BellRingIcon,
  'apply-saved': SendIcon,
};

/** The Needs attention popover's list: one quiet row per action, each dismissible. */
function NextActions({
  actions,
  dismissedCount = 0,
  onDismiss,
  onRestore,
}: {
  actions: readonly HomeAction[];
  dismissedCount?: number;
  onDismiss?: (id: string) => void;
  onRestore?: () => void;
}) {
  const restore =
    dismissedCount > 0 && onRestore ? (
      <button
        tabIndex={0}
        type="button"
        data-option
        onClick={onRestore}
        className={cn(
          quietButtonClass,
          'h-7 self-start px-2 text-[length:var(--fs-xs)] font-medium text-ink2',
        )}
      >
        {actions.length === 0 ? 'Show hidden actions' : `Restore ${dismissedCount} dismissed`}
      </button>
    ) : null;
  if (actions.length === 0) {
    return (
      <>
        <span className={cn(metaClass, 'min-w-0 px-2 py-1 leading-5')}>
          {dismissedCount > 0
            ? `${dismissedCount} action${dismissedCount === 1 ? '' : 's'} snoozed.`
            : 'No urgent items. Replies, alerts, and saved roles will appear here.'}
        </span>
        {restore}
      </>
    );
  }
  return (
    <>
      <ol className="flex min-w-0 flex-col gap-px">
        {actions.map((action) => {
          const ActionIcon = ACTION_ICONS[action.id] ?? ArrowRightIcon;
          const body = (
            <>
              <ActionIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
              <span
                className="min-w-0 flex-1 truncate text-[length:var(--fs-sm)] text-ink"
                title={action.detail}
              >
                {action.title}
              </span>
              <span className="inline-flex shrink-0 items-center gap-0.5 text-[length:var(--fs-xs)] font-medium text-ink3 transition-colors group-hover:text-ink">
                {action.cta}
                <ArrowRightIcon className="h-3 w-3" aria-hidden />
              </span>
            </>
          );
          const className =
            'group flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 transition-colors hover:bg-[var(--jobs-muted-fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';
          return (
            <li key={action.id} className="flex min-w-0 items-center gap-0.5">
              {'to' in action ? (
                <Link to={action.to} data-option className={className}>
                  {body}
                </Link>
              ) : null}
              {onDismiss ? (
                <button
                  tabIndex={0}
                  type="button"
                  data-option
                  onClick={() => onDismiss(action.id)}
                  title="Dismiss for now"
                  aria-label={`Dismiss ${action.title}`}
                  className={cn(quietButtonClass, 'grid size-7 shrink-0 place-items-center')}
                >
                  <XIcon className="h-3 w-3" aria-hidden />
                </button>
              ) : null}
            </li>
          );
        })}
      </ol>
      {restore}
    </>
  );
}

/**
 * "Needs attention" folded into one pill in Home's command row: the count on
 * the pill while something waits, the actions in its popover. With nothing to
 * do the label folds to its icon on phones.
 */
export function NeedsAttentionMenu({
  actions,
  dismissedCount = 0,
  busy = false,
  onDismiss,
  onRestore,
}: {
  actions: readonly HomeAction[];
  dismissedCount?: number;
  busy?: boolean;
  onDismiss?: (id: string) => void;
  onRestore?: () => void;
}) {
  const count = actions.length;
  return (
    <span className="inline-flex shrink-0">
      <FilterDropdown
        label="Needs attention"
        value={count > 0 ? `${count} to do` : null}
        active={count > 0}
        icon={ZapIcon}
        align="end"
        width={340}
        ariaLabel={
          busy && count === 0
            ? 'Needs attention, checking'
            : count > 0
              ? `Needs attention: ${count} ${count === 1 ? 'item' : 'items'}`
              : 'Needs attention: nothing urgent'
        }
        {...(count > 0 ? {} : { className: 'jobs-cmd-phone-icon' })}
      >
        {() => (
          <div aria-busy={busy} className="flex flex-col gap-1 p-1.5">
            <NextActions
              actions={actions}
              dismissedCount={dismissedCount}
              {...(onDismiss ? { onDismiss } : {})}
              {...(onRestore ? { onRestore } : {})}
            />
          </div>
        )}
      </FilterDropdown>
    </span>
  );
}

export function WatchlistCard({ data }: { data: HomeDiscoverData }) {
  const { watching, total, error } = data;
  return (
    <HomeCard
      id="home-alerts"
      title="Company watchlist"
      action={{
        label: 'Manage',
        to: watching.length ? `${JOBS_PATHS.search}?watchlist=1` : JOBS_PATHS.search,
      }}
    >
      {error ? (
        <p className="text-sm text-ink2">Watchlist unavailable. Retry from Companies &amp; Jobs.</p>
      ) : total === undefined ? (
        <Skeleton className="h-12 w-full" />
      ) : watching.length === 0 ? (
        <CompactPrompt
          title="Keep track of target employers"
          hint="Watch companies to see their open roles and careers pages here."
          action={<ActionLink to={JOBS_PATHS.search}>Choose companies</ActionLink>}
        />
      ) : (
        <ul>
          {watching.slice(0, 4).map((item) => (
            <li key={item.s}>
              <Link className={rowLinkClass} to={companyPath(item.s)}>
                <RowMark name={item.n} />
                <span className="truncate">{item.n}</span>
                <ArrowRightIcon className="ml-auto size-3.5" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </HomeCard>
  );
}

function NoInterviews() {
  const scheduling = useSchedulingAvailable();
  if (!scheduling) {
    return (
      <CompactPrompt
        title="No interviews scheduled"
        hint="New interview requests will appear here."
        action={<ActionLink to={JOBS_PATHS.mockInterviews}>Mock interviews</ActionLink>}
      />
    );
  }
  return (
    <CompactPrompt
      title="No interviews scheduled"
      hint="Share a booking link or rehearse in Mock Interviews."
      action={<ActionLink to={JOBS_PATHS.scheduler}>Open scheduler</ActionLink>}
    />
  );
}

export function InterviewsCard({
  tile,
  upcoming,
  onRetry,
}: {
  tile: Tile<InterviewEvent[]>;
  upcoming: readonly InterviewEvent[];
  onRetry: () => void;
}) {
  const signedIn = useSignedIn();
  const gate = useFeatureGate();
  return (
    <HomeCard
      id="home-interviews"
      title="Upcoming interviews"
      action={
        tile.status === 'private' || !signedIn
          ? undefined
          : { label: 'All', to: JOBS_PATHS.interviews }
      }
    >
      <TileBody tile={tile} signedOut="Sign in to see interview requests." onRetry={onRetry}>
        {() =>
          upcoming.length === 0 ? (
            <NoInterviews />
          ) : (
            <ul className="grid grid-cols-[minmax(0,1fr)] divide-y divide-[color:var(--jobs-hairline)]">
              {upcoming.slice(0, 3).map((event) => {
                const waiting = event.status === 'action_required';
                return (
                  <li
                    key={event.id}
                    className="flex items-center gap-2.5 py-2 first:pt-0 last:pb-0"
                  >
                    <span
                      className={cn('jobs-dot', waiting ? 'jobs-dot--warn' : 'jobs-dot--neutral')}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1">
                      <span
                        className="block truncate text-[length:var(--fs-sm)] font-medium text-ink"
                        title={event.title}
                      >
                        {event.title}
                      </span>
                      <span className={cn(metaClass, 'block truncate')}>
                        {waiting
                          ? 'Waiting on your reply'
                          : event.startsAt
                            ? formatMediumDateTime(event.startsAt)
                            : 'Time not set yet'}
                        {event.counterpart ? ` · ${event.counterpart}` : ''}
                      </span>
                    </span>
                    {waiting && event.threadId && gate(['jobs_inbox']) ? (
                      <Link
                        to={inboxThreadPath(event.threadId)}
                        className={cn(cardLinkClass, 'shrink-0')}
                        aria-label={`Reply to ${event.title}`}
                      >
                        Reply
                        <ArrowRightIcon className="size-3" aria-hidden />
                      </Link>
                    ) : !waiting && gate(['jobs_interviews']) ? (
                      <Link
                        to={JOBS_PATHS.mockInterviews}
                        className={cn(cardLinkClass, 'shrink-0')}
                        aria-label={`Practice for ${event.title}`}
                      >
                        Practice
                        <ArrowRightIcon className="h-3 w-3" aria-hidden />
                      </Link>
                    ) : (
                      <Link
                        to={JOBS_PATHS.interviews}
                        className={cn(cardLinkClass, 'shrink-0')}
                        aria-label={`View ${event.title}`}
                      >
                        View
                        <ArrowRightIcon className="size-3" aria-hidden />
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          )
        }
      </TileBody>
    </HomeCard>
  );
}

const READINESS_COPY: Readonly<Record<Exclude<ResumeReadiness, 'missing'>, string>> = {
  ready: 'Ready for matching',
  processing: 'Still reading your résumé…',
  needs_review: 'Review extracted fields for reliable matches',
  failed: 'Couldn’t read this file — upload another',
};

export function ResumeCard({
  tile,
  readiness,
  onRetry,
}: {
  tile: Tile<ResumeTile | null>;
  readiness: ResumeReadiness | null;
  onRetry: () => void;
}) {
  const hasResume = tile.status === 'ready' && tile.data !== null;
  return (
    <HomeCard
      id="home-resume"
      title="Résumé readiness"
      action={hasResume ? { label: 'My résumés', to: JOBS_PATHS.resumes } : undefined}
    >
      <TileBody tile={tile} signedOut="Sign in to manage your résumés." onRetry={onRetry}>
        {(data) =>
          !data ? (
            <CompactPrompt
              title="Upload your résumé"
              hint="Tailor it for each role you apply to."
              action={<ActionLink to={JOBS_PATHS.resumes}>Upload</ActionLink>}
            />
          ) : (
            <div className="grid gap-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p
                    className="truncate text-[length:var(--fs-sm)] font-medium text-ink"
                    title={data.resume.title}
                  >
                    {displayResumeTitle(data.resume.title)}
                  </p>
                  <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[length:var(--fs-xs)] text-ink2">
                    <span
                      className={cn(
                        'jobs-dot',
                        readiness === 'ready' || readiness == null
                          ? 'jobs-dot--good'
                          : 'jobs-dot--warn',
                      )}
                      aria-hidden
                    />
                    <span className="truncate">
                      {READINESS_COPY[readiness && readiness !== 'missing' ? readiness : 'ready']}
                    </span>
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <Link
                      to={`${JOBS_PATHS.resumes}?view=editor&resume=${encodeURIComponent(data.resume.id)}`}
                      className={cardLinkClass}
                    >
                      Edit résumé
                    </Link>
                    <Link
                      to={`${JOBS_PATHS.resumes}?view=editor&resume=${encodeURIComponent(data.resume.id)}&panel=tailor`}
                      className={cardLinkClass}
                    >
                      Tailor for a job
                    </Link>
                  </div>
                </div>
              </div>
              {readiness === 'ready' ? (
                <CompactPrompt
                  title="Ready to tailor"
                  hint="Save a role with its requirements to prepare a targeted résumé."
                  action={<ActionLink to={JOBS_PATHS.search}>Save a role</ActionLink>}
                />
              ) : null}
            </div>
          )
        }
      </TileBody>
    </HomeCard>
  );
}

/** What waits in the hiring inbox. Follow-ups have their own card. */
export function InboxCard({
  unread,
  mail,
  onRetry,
}: {
  unread: number;
  /** Sent threads still waiting on a reply. */
  mail: Tile<number>;
  onRetry: () => void;
}) {
  // Unread messages arrive on their own feed: show them even when this one fails.
  const tile: Tile<number> =
    unread > 0 && mail.status !== 'ready' ? { status: 'ready', data: 0 } : mail;
  return (
    <HomeCard
      id="home-outreach"
      title="Inbox"
      action={{ label: 'Open inbox', to: JOBS_PATHS.inbox }}
    >
      <TileBody tile={tile} signedOut="Sign in to see your inbox." onRetry={onRetry}>
        {(awaitingReplies) => {
          if (unread === 0 && awaitingReplies === 0) {
            return (
              <CompactPrompt
                title="All caught up"
                hint="Recruiter replies and application updates arrive here."
              />
            );
          }
          const pills: JobsStat[] = [
            {
              id: 'unread',
              label: unread === 1 ? 'unread message' : 'unread messages',
              value: unread,
              hue: unread > 0 ? 'indigo' : 'teal',
              to: JOBS_PATHS.inbox,
            },
            {
              id: 'awaiting',
              label: 'awaiting reply',
              value: awaitingReplies,
              hue: awaitingReplies > 0 ? 'amber' : 'teal',
              to: inboxPath({ folder: 'awaiting' }),
            },
          ];
          return <JobsStatPills label="Inbox summary" items={pills} />;
        }}
      </TileBody>
    </HomeCard>
  );
}
