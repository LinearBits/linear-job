import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Award,
  BellRing,
  CalendarClock,
  Code2,
  Hourglass,
  Inbox,
  MessageSquareReply,
  MonitorPlay,
  Plus,
  Send,
  UserRoundCheck,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useFeatureGate, type FeatureFlagKey } from '@/platform/config/useSiteConfigFeatures';
import { openAuthDialog } from '@/platform/session/authDialogStore';
import { MlBadge } from '@linearbits/design/components/MlBadge';
import { Skeleton } from '@linearbits/design/components';
import { JobsStatPills } from '@jobs/design/components/JobsCommandRow';
import type { JobsHue } from '@jobs/design/jobsHue';
import { LearnLink } from '@jobs/shell/components/LearnLink';
import {
  JOBS_PATHS,
  LEARN_LINKS,
  inboxThreadPath,
  resumeMatchesPath,
  searchJobPath,
} from '@jobs/jobsPaths';
import { formatMediumDateTime } from '@jobs/lib/format/formatDate';
import { relativeTime } from '@jobs/lib/utils/relativeTime';
import { roleLabel } from '@jobs/shell/jobs/data/roleTaxonomy';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { stageOf, statusLabel } from '@jobs/shell/hub/applications/pipelineMeta';
import { useSchedulingAvailable } from '@jobs/shell/pipeline/useSchedulingAvailable';
import { useInterviewPrep } from '@jobs/shell/pipeline/interviews/InterviewSidebar';
import {
  applicationCompany,
  applicationTitle,
  stageEvent,
  trackerCardPath,
} from '@jobs/shell/pipeline/applications/applicationText';
import { followUpOverdueDays } from '@jobs/shell/pipeline/applications/trackerSignals';
import type { InterviewEvent, JobSummary } from '@jobs/lib/types/jobTypes';
import { CompanyLogo } from '@jobs/shell/market/marketUi';
import { displayResumeTitle } from '@jobs/shell/resumes/library/resumeSummary';
import {
  PIPELINE_STAGES,
  savedSearchPath,
  weeklyApplied,
  type HomeAction,
  type ResumeReadiness,
  type SavedSearchSummary,
} from './jobsHomeModel';
import type { PipelineTile, ResumeTile, Tile } from './useJobsHomeData';
import { STRONG_FIT_SCORE, isStrongFit } from '@jobs/shell/jobs/data/fitThresholds';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { WeeklyActivityChart } from './WeeklyActivityChart';
import { WeeklyGoal, quietButtonClass } from './WeeklyGoal';
import { useWeeklyGoal } from '@jobs/shell/dashboard/useWeeklyGoal';
import '@jobs/shell/pipeline/playCards.css';

const cardLinkClass = 'jobs-card__link';

/** A list row: rows sit flush with the card's padding and only tint on hover. */
const rowLinkClass =
  'jobs-row -mx-2 flex items-center gap-2.5 rounded-md px-2 py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';

const metaClass = 'text-[length:var(--fs-xs)] text-ink3';

/**
 * The list rows' leading mark: the employer's logo when the catalog has one
 * (or Learn's bundled mark for the big names), its initials otherwise; the
 * same mark Home's role and company tiles show.
 */
function RowMark({ name, job }: { name: string; job?: JobSummary | null | undefined }) {
  return (
    <span aria-hidden className="shrink-0">
      <CompanyLogo
        name={name}
        slug={job?.companySlug ?? ''}
        {...(job?.companyLogoUrl ? { logoUrl: job.companyLogoUrl } : {})}
        size="xs"
      />
    </span>
  );
}

/** A small sentence-case label over a group of rows inside a card. */
function RowsLabel({ children }: { children: ReactNode }) {
  return <h3 className="text-[length:var(--fs-xs)] font-medium text-ink3">{children}</h3>;
}

/** A Home card: a flat hairline panel with a title row (and one link) over its body. */
function HomeCard({
  id,
  title,
  action,
  className,
  children,
}: {
  id: string;
  title: string;
  action?: { label: string; to: string } | undefined;
  className?: string | undefined;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className={cn('jobs-card jobs-home-card flex min-w-0 flex-col', className)}
    >
      <header className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1">
        <h2
          id={id}
          className="min-w-0 flex-[1_1_8rem] break-words text-sm font-semibold tracking-[-0.01em] text-ink"
        >
          {title}
        </h2>
        {action ? (
          <Link to={action.to} className="jobs-card__link ms-auto shrink-0">
            {action.label}
            <ArrowRight className="h-3 w-3" aria-hidden />
          </Link>
        ) : null}
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 pb-4 pt-1">{children}</div>
    </section>
  );
}

/** The small sign-in control a signed-out card offers. */
function SignInButton() {
  return (
    <button
      type="button"
      onClick={() => openAuthDialog({ source: 'jobs-home-card' })}
      className={cardLinkClass}
    >
      Sign in
      <ArrowRight className="h-3.5 w-3.5" aria-hidden />
    </button>
  );
}

/** A card with nothing to list: one line of guidance and its next step. */
function CompactPrompt({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[length:var(--fs-sm)] leading-5">
      <span className="font-medium text-ink2">{title}</span>
      {hint ? <span className={metaClass}>{hint}</span> : null}
      {action ? <span className="text-[length:var(--fs-xs)]">{action}</span> : null}
    </p>
  );
}

function ActionLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className={cardLinkClass}>
      {children}
      <ArrowRight className="h-3.5 w-3.5" aria-hidden />
    </Link>
  );
}

function RetryButton({ onRetry }: { onRetry: () => void }) {
  return (
    <button type="button" onClick={onRetry} className={cardLinkClass}>
      Try again
    </button>
  );
}

/** A card body that waits for its tile, and says plainly when it cannot show it. */
function TileBody<T>({
  tile,
  signedOut,
  onRetry,
  children,
}: {
  tile: Tile<T>;
  signedOut: string;
  onRetry: () => void;
  children: (data: T) => ReactNode;
}) {
  switch (tile.status) {
    case 'loading':
      return (
        <div className="grid gap-2" aria-busy="true" aria-label="Loading">
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-3 w-3/4" />
        </div>
      );
    case 'signed-out':
      return <CompactPrompt title={signedOut} action={<SignInButton />} />;
    case 'private':
      return (
        <CompactPrompt
          title="Private to the member"
          hint="Hidden while you view this account as its member."
        />
      );
    case 'error':
      return (
        <p className={cn(metaClass, 'leading-5')}>
          Couldn’t load this right now. <RetryButton onRetry={onRetry} />
        </p>
      );
    default:
      return <>{children(tile.data)}</>;
  }
}

const ACTION_ICONS: Readonly<Record<string, LucideIcon>> = {
  'interview-soon': CalendarClock,
  'interview-reply': MessageSquareReply,
  'follow-up': UserRoundCheck,
  unread: Inbox,
  'awaiting-replies': Hourglass,
  'alert-matches': BellRing,
  'apply-saved': Send,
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
            : 'No urgent items. Replies, alerts, follow-ups, and saved roles will appear here.'}
        </span>
        {restore}
      </>
    );
  }
  return (
    <>
      <ol className="flex min-w-0 flex-col gap-px">
        {actions.map((action) => {
          const ActionIcon = ACTION_ICONS[action.id] ?? ArrowRight;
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
                <ArrowRight className="h-3 w-3" aria-hidden />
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
              ) : (
                <LearnLink href={action.href} data-option className={className}>
                  {body}
                </LearnLink>
              )}
              {onDismiss ? (
                <button
                  type="button"
                  data-option
                  onClick={() => onDismiss(action.id)}
                  title="Dismiss for now"
                  aria-label={`Dismiss ${action.title}`}
                  className={cn(quietButtonClass, 'grid size-7 shrink-0 place-items-center')}
                >
                  <X className="h-3 w-3" aria-hidden />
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
        icon={Zap}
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

/** The active pipeline as one line of stage counts whose dots carry the stage colour. */
function StageFunnel({ stages }: { stages: PipelineTile['stages'] }) {
  const items = PIPELINE_STAGES.filter((stage) => stages.stages[stage] > 0);
  if (items.length === 0) return null;
  return (
    <JobsStatPills
      label="Tracker stages"
      items={items.map((stage) => ({
        id: stage,
        label: statusLabel(stage),
        value: stages.stages[stage],
        hue: stageOf(stage).hue,
        to: `${JOBS_PATHS.pipeline}?stage=${stage}`,
      }))}
    />
  );
}

/** "due today", "3d overdue" (calendar days, as the tracker counts), or "due soon". */
function followUpDue(iso: string, now: number): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return 'due';
  if (at > now) return 'due soon';
  const days = followUpOverdueDays(at, now);
  return days < 1 ? 'due today' : `${days}d overdue`;
}

/** A status as a coloured dot beside its plain label. */
function StatusText({ hue, children }: { hue: JobsHue; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[length:var(--fs-xs)] text-ink2">
      <span data-hue={hue} className="jobs-dot" aria-hidden />
      {children}
    </span>
  );
}

export function PipelineCard({
  tile,
  activity,
  now,
  onRetry,
  className,
  wide = false,
}: {
  tile: Tile<PipelineTile>;
  /** When recent applications were sent; the weekly chart shows once any fall in range. */
  activity?: Tile<readonly string[]>;
  now?: number;
  onRetry: () => void;
  className?: string | undefined;
  /**
   * Spans most of Home's width: the numbers and chart sit beside the follow-ups
   * and recent roles (from lg up) instead of stacking into one tall column.
   */
  wide?: boolean;
}) {
  const [weeklyGoal, setWeeklyGoal] = useWeeklyGoal();
  const weeks = activity?.status === 'ready' ? weeklyApplied(activity.data, now) : [];
  const showActivity = weeks.some((week) => week.applied > 0);
  return (
    <HomeCard
      id="home-pipeline"
      title="Job tracker"
      action={{ label: 'Open tracker', to: JOBS_PATHS.pipeline }}
      className={className}
    >
      <TileBody tile={tile} signedOut="Sign in to track applications." onRetry={onRetry}>
        {(data) => {
          const { stages } = data;
          const interviewingCount = stages.stages.interviewing ?? 0;
          const offerCount = stages.stages.offer ?? 0;
          const appliedCount = stages.stages.applied ?? 0;
          const totalSubmitted = appliedCount + interviewingCount + offerCount;
          const conversionPct =
            totalSubmitted > 0 && interviewingCount + offerCount > 0
              ? Math.round(((interviewingCount + offerCount) / totalSubmitted) * 100)
              : null;
          let activeStreakWeeks = 0;
          for (let idx = weeks.length - 1; idx >= 0; idx -= 1) {
            if ((weeks[idx]?.applied ?? 0) > 0) activeStreakWeeks += 1;
            else break;
          }
          const pace = [
            data.local && stages.appliedLast7 != null
              ? `${stages.appliedLast7} applied this week`
              : null,
            stages.appliedLast30 != null && stages.appliedLast30 !== stages.appliedLast7
              ? `${stages.appliedLast30} in 30 days`
              : null,
            conversionPct != null ? `${conversionPct}% interview rate` : null,
            activeStreakWeeks >= 2 ? `${activeStreakWeeks}w streak` : null,
            stages.closed > 0 ? `${stages.closed} closed` : null,
          ].filter(Boolean);
          const summary = (
            <div className="flex min-w-0 flex-col gap-3">
              <div className="grid gap-3">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="text-2xl font-semibold leading-none tracking-[-0.02em] tabular-nums text-ink">
                    {stages.active}
                  </span>
                  <span className="text-[length:var(--fs-sm)] text-ink3">
                    active {stages.active === 1 ? 'application' : 'applications'}
                  </span>
                  {data.local ? <span className="jobs-pill">On this device</span> : null}
                  {pace.length > 0 ? (
                    <span className={cn(metaClass, 'tabular-nums sm:ml-auto')}>
                      {pace.join(' · ')}
                    </span>
                  ) : null}
                </div>
                {!data.local ? (
                  <WeeklyGoal
                    applied={stages.appliedLast7 ?? 0}
                    goal={weeklyGoal}
                    onChange={setWeeklyGoal}
                  />
                ) : null}
              </div>
              {showActivity ? <WeeklyActivityChart weeks={weeks} goal={weeklyGoal} /> : null}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[length:var(--fs-xs)]">
                <StageFunnel stages={stages} />
                <Link to={`${JOBS_PATHS.pipeline}?add=1`} className={cn(cardLinkClass, 'ml-auto')}>
                  <Plus className="h-3 w-3" aria-hidden />
                  Log an application
                </Link>
              </div>
            </div>
          );
          const lists = (
            <div
              className={cn(
                'flex min-w-0 flex-col gap-3',
                wide &&
                  'lg:border-l lg:border-[var(--jobs-hairline)] lg:pl-5 lg:[&>*:first-child]:border-t-0 lg:[&>*:first-child]:pt-0',
              )}
            >
              {data.followUps.length > 0 ? (
                <div className="grid gap-1 border-t border-[var(--jobs-hairline)] pt-3">
                  <RowsLabel>Follow-ups due</RowsLabel>
                  <ul aria-label="Follow-ups due" className="grid grid-cols-[minmax(0,1fr)]">
                    {data.followUps.slice(0, 2).map((item) => (
                      <li key={item.id}>
                        <Link
                          to={
                            item.applicationId
                              ? trackerCardPath(item.applicationId)
                              : JOBS_PATHS.pipeline
                          }
                          className={rowLinkClass}
                        >
                          <span className="jobs-dot jobs-dot--warn" aria-hidden />
                          <span className="min-w-0 flex-1 truncate text-[length:var(--fs-sm)] text-ink">
                            Follow up with{' '}
                            <span className="font-medium">
                              {item.contactName || item.companyName || 'your contact'}
                            </span>
                            {item.contactName && item.companyName ? (
                              <span className="text-ink3"> · {item.companyName}</span>
                            ) : null}
                          </span>
                          <time
                            dateTime={item.followUpAt}
                            className={cn(metaClass, 'shrink-0 tabular-nums')}
                          >
                            {followUpDue(item.followUpAt, now ?? Date.now())}
                          </time>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {data.recent.length > 0 ? (
                <div className="grid gap-1 border-t border-[var(--jobs-hairline)] pt-3">
                  <RowsLabel>Recently updated</RowsLabel>
                  <ul className="grid grid-cols-[minmax(0,1fr)]">
                    {data.recent.slice(0, 3).map((application) => {
                      const title = applicationTitle(application);
                      const company = applicationCompany(application);
                      const stage = stageOf(application.status);
                      const event = stageEvent(application);
                      return (
                        <li key={application.id}>
                          <Link to={trackerCardPath(application.id)} className={rowLinkClass}>
                            <RowMark name={company} job={application.job} />
                            <span className="min-w-0 flex-1">
                              <span
                                className="block truncate text-[length:var(--fs-sm)] font-medium text-ink"
                                title={title}
                              >
                                {title}
                              </span>
                              <span className={cn(metaClass, 'block truncate')}>{company}</span>
                            </span>
                            <span className="flex shrink-0 flex-col items-end gap-0.5">
                              <StatusText hue={stage.hue}>
                                {statusLabel(application.status)}
                              </StatusText>
                              <time dateTime={event.at} className={cn(metaClass, 'tabular-nums')}>
                                {relativeTime(event.at)}
                              </time>
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : (
                <CompactPrompt
                  title="Nothing tracked yet"
                  hint="Save a role from search and it lands here."
                  action={<ActionLink to={JOBS_PATHS.search}>Find roles</ActionLink>}
                />
              )}
            </div>
          );
          return (
            <div
              className={cn(
                'flex flex-1 flex-col gap-3',
                wide &&
                  'lg:grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-start lg:gap-x-5',
              )}
            >
              {summary}
              {lists}
            </div>
          );
        }}
      </TileBody>
    </HomeCard>
  );
}

export function SavedSearchesCard({
  tile,
  onRetry,
  className,
}: {
  tile: Tile<SavedSearchSummary>;
  onRetry: () => void;
  className?: string | undefined;
}) {
  return (
    <HomeCard
      id="home-alerts"
      title="Saved-search matches"
      className={className}
      action={
        tile.status === 'ready' && tile.data.total > 0
          ? { label: 'Search', to: JOBS_PATHS.search }
          : undefined
      }
    >
      <TileBody tile={tile} signedOut="Sign in to save searches with alerts." onRetry={onRetry}>
        {(data) =>
          data.total === 0 ? (
            <CompactPrompt
              title="No saved searches yet"
              hint="Save a search to get alerts on new roles."
              action={<ActionLink to={JOBS_PATHS.search}>Search</ActionLink>}
            />
          ) : data.withHits.length === 0 ? (
            <CompactPrompt
              title="No matches yet"
              hint={`Watching ${data.total} saved ${data.total === 1 ? 'search' : 'searches'}.`}
            />
          ) : (
            <ul className="grid grid-cols-[minmax(0,1fr)]">
              {data.withHits.slice(0, 4).map((search) => (
                <li key={search.id}>
                  <Link to={savedSearchPath(search.id)} className={rowLinkClass}>
                    <BellRing className="size-3.5 shrink-0 text-ink3" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span
                        className="block truncate text-[length:var(--fs-sm)] font-medium text-ink"
                        title={search.name}
                      >
                        {search.name}
                      </span>
                      {search.lastAlertAt ? (
                        <span className={cn(metaClass, 'block truncate')}>
                          Last alert {relativeTime(search.lastAlertAt)}
                        </span>
                      ) : null}
                    </span>
                    <span
                      className="shrink-0 text-[length:var(--fs-xs)] font-medium tabular-nums text-ink2"
                      title="Roles this search has alerted you about"
                    >
                      {search.hitCount} {search.hitCount === 1 ? 'match' : 'matches'}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )
        }
      </TileBody>
    </HomeCard>
  );
}

function NoInterviews() {
  const prep = useInterviewPrep();
  const gate = useFeatureGate();
  const scheduling = useSchedulingAvailable();
  if (!gate(['learn']) || !prep) {
    if (!scheduling)
      return (
        <CompactPrompt
          title="No interviews scheduled"
          hint="New interview requests will appear here."
        />
      );
    return (
      <CompactPrompt
        title="No interviews scheduled"
        hint="Share a booking link to arrange a time."
        action={<ActionLink to={JOBS_PATHS.scheduler}>Open scheduler</ActionLink>}
      />
    );
  }
  // A date set for Learn practice is an interview too: show it instead of "none".
  if (prep?.label) {
    return (
      <div className="flex min-w-0 items-center gap-2.5">
        <CalendarClock className="size-3.5 shrink-0 text-ink3" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-[length:var(--fs-sm)] font-medium text-ink">
          {prep.label}
        </span>
        <button type="button" onClick={prep.practice} className={cn(cardLinkClass, 'shrink-0')}>
          Practice
          <ArrowRight className="h-3 w-3" aria-hidden />
        </button>
        <button
          type="button"
          onClick={prep.setUp}
          aria-label="Change your interview"
          className={cn(cardLinkClass, 'shrink-0')}
        >
          Change
        </button>
      </div>
    );
  }
  return (
    <CompactPrompt
      title="No interviews scheduled"
      hint="Employer requests land here."
      action={
        prep ? (
          <button type="button" onClick={prep.setUp} className={cardLinkClass}>
            Set a date
          </button>
        ) : undefined
      }
    />
  );
}

export function InterviewsCard({
  tile,
  upcoming,
  onRetry,
  className,
}: {
  tile: Tile<InterviewEvent[]>;
  upcoming: readonly InterviewEvent[];
  onRetry: () => void;
  className?: string | undefined;
}) {
  const signedIn = useSignedIn();
  const gate = useFeatureGate();
  return (
    <HomeCard
      id="home-interviews"
      title="Upcoming interviews"
      className={className}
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
                        <ArrowRight className="size-3" aria-hidden />
                      </Link>
                    ) : !waiting && gate(['learn']) ? (
                      <LearnLink
                        href={LEARN_LINKS.practice()}
                        className={cn(cardLinkClass, 'shrink-0')}
                        aria-label={`Practice for ${event.title}`}
                      >
                        Practice
                        <ArrowRight className="h-3 w-3" aria-hidden />
                      </LearnLink>
                    ) : (
                      <Link
                        to={JOBS_PATHS.interviews}
                        className={cn(cardLinkClass, 'shrink-0')}
                        aria-label={`View ${event.title}`}
                      >
                        View
                        <ArrowRight className="size-3" aria-hidden />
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
  className,
}: {
  tile: Tile<ResumeTile | null>;
  readiness: ResumeReadiness | null;
  onRetry: () => void;
  className?: string | undefined;
}) {
  const hasResume = tile.status === 'ready' && tile.data !== null;
  return (
    <HomeCard
      id="home-resume"
      title="Résumé & top matches"
      action={hasResume ? { label: 'All matches', to: resumeMatchesPath() } : undefined}
      className={className}
    >
      <TileBody tile={tile} signedOut="Sign in to match your résumé." onRetry={onRetry}>
        {(data) =>
          !data ? (
            <CompactPrompt
              title="No résumé yet"
              hint="Upload one to see your fit on every role."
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
                {data.strongMatches != null ? (
                  <p className="shrink-0 text-right">
                    <span className="block text-2xl font-semibold leading-none tracking-[-0.02em] tabular-nums text-ink">
                      {data.strongMatches}
                    </span>
                    <span className="mt-1 inline-flex items-center gap-1 text-[length:var(--fs-xs)] text-ink3">
                      at {STRONG_FIT_SCORE}%+ <MlBadge />
                    </span>
                  </p>
                ) : null}
              </div>
              {data.topMatches.length > 0 ? (
                <ul className="grid grid-cols-[minmax(0,1fr)] border-t border-[var(--jobs-hairline)] pt-2">
                  {data.topMatches.map(({ job, match }) => (
                    <li key={job.id}>
                      <Link to={searchJobPath(job.id)} className={rowLinkClass}>
                        <RowMark name={job.companyName} job={job} />
                        <span className="min-w-0 flex-1">
                          <span
                            className="block truncate text-[length:var(--fs-sm)] font-medium text-ink"
                            title={job.title}
                          >
                            {job.title}
                          </span>
                          <span className={cn(metaClass, 'block truncate')}>
                            {job.companyName}
                            {job.roleCategory ? ` · ${roleLabel(job.roleCategory)}` : ''}
                          </span>
                        </span>
                        <span
                          className={cn(
                            'shrink-0 text-[length:var(--fs-xs)] font-semibold tabular-nums',
                            isStrongFit(match.score) ? 'text-good' : 'text-ink2',
                          )}
                        >
                          {Math.round(match.score)}%
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : readiness === 'ready' && data.scoring === 'failed' ? (
                <CompactPrompt
                  title="Matches did not load"
                  action={<RetryButton onRetry={onRetry} />}
                />
              ) : readiness === 'ready' && data.scoring === 'pending' ? (
                <CompactPrompt title="Scoring roles" hint="Matches appear in a few minutes." />
              ) : readiness !== 'ready' ? null : (
                <CompactPrompt
                  title="No strong matches yet"
                  hint="New roles are scored as they arrive."
                  action={<ActionLink to={JOBS_PATHS.search}>Browse roles</ActionLink>}
                />
              )}
            </div>
          )
        }
      </TileBody>
    </HomeCard>
  );
}

const LEARN_ITEMS: readonly {
  flags: FeatureFlagKey[];
  label: string;
  detail: string;
  href: () => string;
  icon: LucideIcon;
}[] = [
  {
    label: 'Practice problems',
    flags: ['learn'],
    detail: 'Timed coding by pattern',
    href: LEARN_LINKS.practice,
    icon: Code2,
  },
  {
    label: 'Interview rooms',
    flags: ['interview'],
    detail: 'Rehearse with a partner',
    href: LEARN_LINKS.interviewRoom,
    icon: MonitorPlay,
  },
  {
    label: 'Certifications',
    flags: ['learn', 'certifications'],
    detail: 'Shareable credentials',
    href: LEARN_LINKS.certifications,
    icon: Award,
  },
];

export function LearnCard({ className }: { className?: string | undefined }) {
  const gate = useFeatureGate();
  return (
    <HomeCard id="home-learn" title="Get interview-ready" className={className}>
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-x-4">
        {LEARN_ITEMS.filter(({ flags }) => gate(flags)).map(
          ({ label, detail, href, icon: Icon }) => (
            <li key={label} className="min-w-0">
              <LearnLink href={href()} title={detail} className={rowLinkClass}>
                <Icon className="size-3.5 shrink-0 text-ink3" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[length:var(--fs-sm)] font-medium text-ink">
                    {label}
                  </span>
                  <span className={cn(metaClass, 'block truncate')}>{detail}</span>
                </span>
              </LearnLink>
            </li>
          ),
        )}
      </ul>
    </HomeCard>
  );
}
