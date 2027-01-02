import { PrivateReminderLink } from '@jobs/shell/privateWorkspace/PrivateReminders';
import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  ArrowRightIcon,
  BarChart3Icon,
  KeyRoundIcon,
  PlusIcon,
  RefreshCwIcon,
  RocketIcon,
  SearchIcon,
  RotateCcwIcon,
  SparklesIcon,
  XIcon,
} from 'lucide-react';
import { Skeleton } from '@linearbits/design/components';
import { cn } from '@/lib/utils/cn';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { LIVE_READ } from '@jobs/platform/api/liveRead';
import { useAuth } from '@/platform/session/authContext';
import { useFeatureGate } from '@/platform/config/useSiteConfigFeatures';
import { openAuthDialog } from '@/platform/session/authDialogStore';
import { TOUR_ANCHORS, tourAnchor } from '@/shell/jobsHostSeam';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { useInboxUnread } from '@jobs/shell/pipeline';
import { JobsScrollFrame } from '@jobs/shell/layout/JobsSectionFrame';
import { MenuItem, MenuLabel, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import {
  countedSetupSteps,
  getSetupStatus,
  setupDoneCount,
} from '@jobs/shell/onboarding/onboardingApi';
import { useCompanionStepMode } from '@jobs/shell/onboarding/companionStepMode';
import { jobsAccountScope, scopedJobsKey } from '@jobs/store/jobsAccountScope';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { openJobsTool } from '@jobs/shell/tools/jobsToolsStore';
import { HomeDiscover } from './HomeDiscover';
import { HomeBattlePlanCard } from './HomeBattlePlanCard';
import { HomeSearchPanel } from './HomeSearchPanel';
import { useHomeDiscover } from './useHomeDiscover';
import {
  InboxCard,
  InterviewsCard,
  NeedsAttentionMenu,
  ResumeCard,
  WatchlistCard,
} from './HomeCards';
import { HomeCompanion } from './HomeCompanion';
import { HomeFollowUps } from './HomeFollowUps';
import { HomePipeline } from './HomePipeline';
import { HomeCustomizePanel, useHomeLayout, type HomeCardId } from './HomeCustomize';
import {
  nextActions,
  resumeReadiness,
  upcomingInterviews,
  type HomeActionInput,
} from './jobsHomeModel';
import { useJobsHomeData } from './useJobsHomeData';

/**
 * Whole rows at every width: up to four across, and an odd last card fills a two-column row.
 * They follow Home's own width, since the right dock opens as the window gets wide enough for it.
 */
const CARD_COLUMNS = [
  '',
  '',
  '@min-[40rem]/jobs-home:grid-cols-2',
  '@min-[40rem]/jobs-home:grid-cols-2 @min-[62rem]/jobs-home:grid-cols-3 @min-[40rem]/jobs-home:@max-[62rem]/jobs-home:[&>*:last-child]:col-span-2',
  '@min-[40rem]/jobs-home:grid-cols-2 @min-[80rem]/jobs-home:grid-cols-4',
] as const;

const WeeklyCareerReportDialog = lazy(() =>
  import('./WeeklyCareerReportDialog').then((m) => ({ default: m.WeeklyCareerReportDialog })),
);

export function JobsHome() {
  const { identityEpoch, profile, userId } = useAuth();
  return <JobsHomeContent key={`${identityEpoch}:${profile?.id ?? userId ?? 'guest'}`} />;
}

function useVisibleNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== 'hidden') setNow(Date.now());
    };
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return now;
}

/** The one sign-in prompt a visitor sees, under the search. */
function VisitorCard() {
  return (
    <section aria-labelledby="jobs-home-visitor" className="jobs-visitor-card">
      <span className="jobs-visitor-card__icon" aria-hidden>
        <SparklesIcon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 id="jobs-home-visitor" className="jobs-visitor-card__title">
          Track jobs across devices
        </h2>
        <p className="jobs-visitor-card__text">
          Keep applications, notes and interview plans in sync.
        </p>
      </div>
      <button
        tabIndex={0}
        type="button"
        onClick={() => openAuthDialog({ source: 'jobs-home-hero' })}
        className="jobs-visitor-card__action"
      >
        Sign in
        <ArrowRightIcon className="size-3.5" aria-hidden />
      </button>
    </section>
  );
}

/** The same per-account key the onboarding reminder has always been hidden under. */
const SETUP_DISMISSED_KEY = 'jobs.setupCard.dismissed';

function readSetupDismissed(scope: string): boolean {
  try {
    const store = window.localStorage;
    if (store.getItem(scopedJobsKey(SETUP_DISMISSED_KEY, scope)) === '1') return true;
    return scope === 'guest' && store.getItem(SETUP_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * The unfinished guided setup as one small chip in Home's command row
 * ("Setup 1/6"), not a full-width strip; hidden once done or dismissed.
 */
function SetupChip() {
  const runtime = useAppRuntime();
  const { queryClient } = runtime;
  const scope = jobsAccountScope(runtime);
  const [dismissed, setDismissed] = useState(() => readSetupDismissed(scope));
  const companionMode = useCompanionStepMode();
  const statusQuery = useQuery(
    {
      queryKey: ['jobs', 'setupStatus'],
      enabled: !dismissed,
      queryFn: () => getSetupStatus(),
      ...LIVE_READ,
    },
    queryClient,
  );
  const status = !dismissed ? (statusQuery.data ?? null) : null;
  if (dismissed || !status) return null;
  const done = setupDoneCount(status, companionMode);
  const total = countedSetupSteps(companionMode).length;
  if (done >= total) return null;
  return (
    <span data-hue="teal" className="jobs-setup-chip">
      <Link
        to={JOBS_PATHS.getStarted}
        className="jobs-setup-chip__link"
        title={`Finish setting up: ${done} of ${total} steps done`}
      >
        <RocketIcon className="size-3.5 text-[var(--jh)]" aria-hidden />
        <span>
          Setup{' '}
          <span className="tabular-nums">
            {done}/{total}
          </span>
        </span>
      </Link>
      <button
        tabIndex={0}
        type="button"
        aria-label="Hide setup reminder"
        title="Hide setup reminder"
        className="jobs-setup-chip__close"
        onClick={() => {
          try {
            window.localStorage.setItem(scopedJobsKey(SETUP_DISMISSED_KEY, scope), '1');
          } catch {
            // The chip just comes back next visit.
          }
          setDismissed(true);
        }}
      >
        <XIcon className="size-3" aria-hidden />
      </button>
    </span>
  );
}

function JobsHomeContent() {
  const gate = useFeatureGate();
  const now = useVisibleNow();
  const [reportOpen, setReportOpen] = useState(false);
  const unread = useInboxUnread();
  const { prefs, dismissAction, restoreDismissedActions } = useJobsUiPrefs();
  const signedIn = useSignedIn();
  const { loading: authLoading } = useAuth();
  const {
    followUps,
    pipeline,
    interviews,
    resume,
    activity,
    mail,
    version,
    retry,
    refreshFollowUps,
  } = useJobsHomeData();
  const discover = useHomeDiscover();
  const upcoming = useMemo(
    () => (interviews.status === 'ready' ? upcomingInterviews(interviews.data, now) : []),
    [interviews, now],
  );
  const readiness = resume.status === 'ready' ? resumeReadiness(resume.data?.resume ?? null) : null;
  const actionInput: HomeActionInput = {
    canPractice: gate(['jobs_interviews']),
    hasInbox: gate(['jobs_inbox']),
    stages: pipeline.status === 'ready' ? pipeline.data.stages : null,
    interviews: interviews.status === 'ready' ? upcoming : null,
    unread,
    dueFollowUps: followUps.status === 'ready' ? followUps.data.due.length : 0,
    awaitingReplies: mail.status === 'ready' ? mail.data : 0,
    now,
  };
  const dismissedSet = useMemo(() => new Set(prefs.dismissedActions), [prefs.dismissedActions]);
  const actions = nextActions(actionInput, 3, dismissedSet);
  const dismissedCount = nextActions(actionInput, Infinity).filter((action) =>
    dismissedSet.has(action.id),
  ).length;
  const layout = useHomeLayout();
  const hiddenCards = layout.hidden.size;
  // Says what the Home cards list changed; it outlives the menu that holds the list.
  const [cardsAnnouncement, setCardsAnnouncement] = useState('');
  const settling = [pipeline, interviews].some((tile) => tile.status === 'loading');
  const stale = [followUps, pipeline, interviews, resume, activity].some(
    (tile) => tile.status === 'ready' && tile.stale,
  );
  const cards: Record<HomeCardId, ReactNode> = {
    interviews: (
      <InterviewsCard key="interviews" tile={interviews} upcoming={upcoming} onRetry={retry} />
    ),
    resume: <ResumeCard key="resume" tile={resume} readiness={readiness} onRetry={retry} />,
    alerts: <WatchlistCard key="alerts" data={discover} />,
    outreach: <InboxCard key="outreach" unread={unread} mail={mail} onRetry={retry} />,
  };

  if (authLoading) {
    // Members and visitors open on different pages: wait instead of showing the wrong one.
    return (
      <JobsScrollFrame width="wide" innerClassName="jobs-home">
        <div aria-busy="true" aria-label="Loading" className="jobs-home-lead">
          <Skeleton className="h-72 w-full rounded-lg" />
          <Skeleton className="h-72 w-full rounded-lg" />
        </div>
      </JobsScrollFrame>
    );
  }

  if (!signedIn) {
    const deviceRoles =
      pipeline.status === 'ready' &&
      pipeline.data.local &&
      pipeline.data.stages.active +
        pipeline.data.stages.closed +
        (pipeline.data.stages.history ?? 0) >
        0;
    return (
      <JobsScrollFrame innerClassName="jobs-home jobs-home--visitor">
        <div className="jobs-home-columns jobs-home-intro">
          <HomeSearchPanel data={discover} />
          <VisitorCard />
        </div>
        {deviceRoles ? (
          <HomePipeline tile={pipeline} activity={activity} now={now} onRetry={retry} />
        ) : null}
        <HomeDiscover data={discover} />
      </JobsScrollFrame>
    );
  }

  return (
    <JobsScrollFrame width="wide" innerClassName="jobs-home">
      <header className="jobs-home-head">
        <div>
          <p className="jobs-editorial-kicker">
            {new Date(now).toLocaleDateString(undefined, {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
            })}
          </p>
          <h1 className="jobs-home-head__title jobs-editorial-title text-3xl sm:text-4xl">Today</h1>
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
          <button
            tabIndex={0}
            type="button"
            onClick={() => openJobsTool('smart-apply')}
            className="jobs-btn-hue"
          >
            <RocketIcon className="size-3.5" aria-hidden />
            Smart Apply
          </button>
          <button
            tabIndex={0}
            type="button"
            onClick={() => openJobsTool('pipeline-health')}
            className="jobs-btn-soft"
          >
            <SparklesIcon className="size-3.5" aria-hidden />
            Tools
          </button>
          <SetupChip />
          {actions.length > 0 || dismissedCount > 0 ? (
            <span className="inline-flex shrink-0" {...tourAnchor(TOUR_ANCHORS.jobsNext)}>
              <NeedsAttentionMenu
                actions={actions}
                dismissedCount={dismissedCount}
                busy={settling}
                onDismiss={dismissAction}
                onRestore={restoreDismissedActions}
              />
            </span>
          ) : null}
          <MoreMenu
            iconOnly
            label={
              hiddenCards > 0
                ? `More Home actions, ${hiddenCards} ${hiddenCards === 1 ? 'card' : 'cards'} hidden`
                : 'More Home actions'
            }
            hue="sky"
            width={300}
          >
            {(close) => (
              <>
                <MenuItem
                  icon={BarChart3Icon}
                  hue="sky"
                  label="Weekly report"
                  hint="Your week in numbers, with CSV export"
                  close={close}
                  opensDialog
                  onClick={() => setReportOpen(true)}
                />
                <MenuItem
                  icon={KeyRoundIcon}
                  hue="amber"
                  label="AI providers"
                  hint="Connect Claude, ChatGPT, Gemini, Ollama, or any LLM"
                  to={`${JOBS_PATHS.settings}#ai-keys`}
                  close={close}
                />
                <MenuLabel>
                  {hiddenCards > 0 ? `Home cards · ${hiddenCards} hidden` : 'Home cards'}
                </MenuLabel>
                <HomeCustomizePanel layout={layout} onAnnounce={setCardsAnnouncement} />
              </>
            )}
          </MoreMenu>
          <span role="status" className="sr-only">
            {cardsAnnouncement}
          </span>
          <div className="jobs-home-actions">
            <Link to={JOBS_PATHS.search} className="jobs-btn-soft">
              <SearchIcon className="size-3.5" aria-hidden />
              Find jobs
            </Link>
            <Link to={`${JOBS_PATHS.pipeline}?add=1`} className="jobs-btn-hue">
              <PlusIcon className="size-3.5" aria-hidden />
              Add a job
            </Link>
          </div>
        </div>
      </header>

      {stale ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-[calc(var(--radius)+0.25rem)] border border-border-default bg-surface-100 px-3 py-2 text-[length:var(--fs-xs)] text-foreground-light"
        >
          <RefreshCwIcon className="size-3.5 shrink-0 text-[var(--jh)]" aria-hidden />
          <span className="min-w-0 flex-1">
            Some cards could not refresh. Showing earlier data.
          </span>
          <button tabIndex={0} type="button" onClick={retry} className="jobs-card__link">
            Retry
          </button>
        </div>
      ) : null}

      {actions[0] ? (
        <Link
          to={actions[0].to}
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-edge bg-panel px-4 py-3"
          aria-label={`Next action: ${actions[0].title}`}
        >
          <span className="text-sm font-medium text-ink">{actions[0].title}</span>
          <span className="text-sm font-medium text-accent">{actions[0].cta}</span>
        </Link>
      ) : null}
      <PrivateReminderLink />
      <div className="jobs-home-lead" {...tourAnchor(TOUR_ANCHORS.jobsCards)}>
        <div className="jobs-home-lead__next">
          <HomeFollowUps tile={followUps} now={now} onRetry={retry} onChanged={refreshFollowUps} />
          <HomeBattlePlanCard signedIn={signedIn} version={version} />
        </div>
        <HomePipeline tile={pipeline} activity={activity} now={now} onRetry={retry} />
      </div>

      {layout.visible.length > 0 ? (
        <div
          className={cn(
            'grid min-w-0 grid-cols-[minmax(0,1fr)] items-stretch gap-3',
            CARD_COLUMNS[layout.visible.length],
          )}
        >
          {layout.visible.map((id) => cards[id])}
        </div>
      ) : (
        <p className="jobs-home-empty">
          The other Home cards are hidden.
          <button tabIndex={0} type="button" onClick={layout.reset} className="jobs-card__link">
            <RotateCcwIcon className="size-3" aria-hidden />
            Show all cards
          </button>
        </p>
      )}
      <HomeCompanion />

      {reportOpen ? (
        <Suspense
          fallback={
            <div
              role="status"
              className="fixed bottom-4 end-4 z-[var(--z-modal,100)] rounded-full border border-edge bg-panel px-3 py-1.5 text-[12px] text-ink2 shadow-sm"
            >
              Loading report…
            </div>
          }
        >
          <WeeklyCareerReportDialog open={reportOpen} onClose={() => setReportOpen(false)} />
        </Suspense>
      ) : null}
    </JobsScrollFrame>
  );
}
