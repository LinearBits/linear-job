import { PrivateReminderLink } from '@jobs/shell/privateWorkspace/PrivateReminders';
import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  BellRing,
  CalendarCheck2,
  Kanban,
  KeyRound,
  RefreshCw,
  Rocket,
  RotateCcw,
  Sparkles,
  Target,
  X,
} from 'lucide-react';
import { Skeleton } from '@linearbits/design/components';
import { cn } from '@/lib/utils/cn';
import { useAuth } from '@/platform/session/authContext';
import { useFeatureGate } from '@/platform/config/useSiteConfigFeatures';
import { openAuthDialog } from '@/platform/session/authDialogStore';
import { TOUR_ANCHORS, tourAnchor } from '@/surfaces/learning/learn/tour';
import type { JobsStat } from '@jobs/design/components/JobsCommandRow';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { JOBS_PATHS, resumeMatchesPath } from '@jobs/jobsPaths';
import { useInboxUnread } from '@jobs/shell/pipeline';
import { JobsScrollFrame } from '@jobs/shell/layout/JobsSectionFrame';
import { FoldedStatPills, MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import {
  countedSetupSteps,
  getSetupStatus,
  setupDoneCount,
  type SetupStatus,
} from '@jobs/shell/onboarding/onboardingApi';
import { useCompanionStepMode } from '@jobs/shell/onboarding/companionStepMode';
import { scopedJobsKey } from '@jobs/store/jobsAccountScope';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { HomeDiscover } from './HomeDiscover';
import { HomeBattlePlanCard } from './HomeBattlePlanCard';
import { HomeSearchPanel, RoleShortcuts } from './HomeSearchPanel';
import { useHomeDiscover } from './useHomeDiscover';
import {
  InterviewsCard,
  LearnCard,
  NeedsAttentionMenu,
  PipelineCard,
  ResumeCard,
  SavedSearchesCard,
} from './HomeCards';
import { HomeCustomizeMenu, useHomeLayout, type HomeCardId } from './HomeCustomize';
import {
  nextActions,
  resumeReadiness,
  upcomingInterviews,
  type HomeActionInput,
} from './jobsHomeModel';
import { useJobsHomeData } from './useJobsHomeData';
import { STRONG_FIT_SCORE } from '@jobs/shell/jobs/data/fitThresholds';

const XL_SPAN = {
  2: 'xl:col-span-2',
  3: 'xl:col-span-3',
  4: 'xl:col-span-4',
  6: 'xl:col-span-6',
} as const;

/** Six-track spans that fill whole rows: one card spans all, three take a third, else halves. */
function rowSpans(ids: readonly HomeCardId[]): string {
  return XL_SPAN[ids.length === 1 ? 6 : ids.length === 3 ? 2 : 3];
}

/**
 * Home's card order and grid spans. The tracker is the anchor: it takes four of
 * six tracks over two rows, with the two cards nearest it in the saved order
 * stacked beside it; the cards before and after fill whole rows. Without the
 * tracker the cards simply fill rows. On two-track screens the tracker spans
 * both tracks and an odd card out at the end of a run does too.
 */
export function homeGridLayout(visible: readonly HomeCardId[]): {
  order: HomeCardId[];
  spans: Partial<Record<HomeCardId, string>>;
} {
  const spans: Partial<Record<HomeCardId, string>> = {};
  const runs: HomeCardId[][] = [];
  const at = visible.indexOf('pipeline');
  let order: HomeCardId[];
  if (at < 0) {
    for (const id of visible) spans[id] = rowSpans(visible);
    runs.push([...visible]);
    order = [...visible];
  } else {
    const before = visible.slice(0, at);
    const after = visible.slice(at + 1);
    const beside: HomeCardId[] = [];
    while (beside.length < 2 && before.length > 0) beside.unshift(before.pop()!);
    while (beside.length < 2 && after.length > 0) beside.push(after.shift()!);
    for (const id of before) spans[id] = rowSpans(before);
    for (const id of after) spans[id] = rowSpans(after);
    for (const id of beside) {
      spans[id] = cn('xl:col-span-2', beside.length === 1 && 'xl:row-span-2');
    }
    spans.pipeline = cn(
      'lg:col-span-2',
      beside.length === 0 ? 'xl:col-span-6' : 'xl:col-span-4 xl:row-span-2',
    );
    runs.push(before, [...beside, ...after]);
    order = [...before, 'pipeline', ...beside, ...after];
  }
  for (const run of runs) {
    const last = run[run.length - 1];
    if (last && run.length % 2 === 1) spans[last] = cn(spans[last], 'lg:col-span-2');
  }
  return { order, spans };
}

const WeeklyCareerReportDialog = lazy(() =>
  import('./WeeklyCareerReportDialog').then((m) => ({ default: m.WeeklyCareerReportDialog })),
);

/**
 * `/jobs` › For you: the search hero (what · where · Search, Remote, Browse,
 * recent searches), then the seeker's own search — summary pills, "Needs
 * attention", and the tracker, interviews, saved-search, résumé and Learn cards
 * they can hide and reorder — and what is hiring: the newest roles (fit, Save)
 * and the companies with the most openings. Visitors get a quiet version: one
 * sign-in card, their device tracker once it holds a role, and what is hiring.
 */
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
        <Sparkles className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 id="jobs-home-visitor" className="jobs-visitor-card__title">
          Track jobs across devices
        </h2>
        <p className="jobs-visitor-card__text">
          Save searches, get job alerts and keep your tracker in sync.
        </p>
      </div>
      <button
        type="button"
        onClick={() => openAuthDialog({ source: 'jobs-home-hero' })}
        className="jobs-visitor-card__action"
      >
        Sign in
        <ArrowRight className="size-3.5" aria-hidden />
      </button>
    </section>
  );
}

/** The same per-account key the onboarding reminder has always been hidden under. */
const SETUP_DISMISSED_KEY = 'jobs.setupCard.dismissed';

function readSetupDismissed(): boolean {
  try {
    const store = window.localStorage;
    return (
      store.getItem(scopedJobsKey(SETUP_DISMISSED_KEY)) === '1' ||
      store.getItem(SETUP_DISMISSED_KEY) === '1'
    );
  } catch {
    return false;
  }
}

/**
 * The unfinished guided setup as one small chip in Home's command row
 * ("Setup 1/6"), not a full-width strip; hidden once done or dismissed.
 */
function SetupChip() {
  const [dismissed, setDismissed] = useState(readSetupDismissed);
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const companionMode = useCompanionStepMode();
  useEffect(() => {
    if (dismissed) return;
    let alive = true;
    getSetupStatus()
      .then((next) => alive && setStatus(next))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [dismissed]);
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
        <Rocket className="size-3.5 text-[var(--jh)]" aria-hidden />
        <span>
          Setup{' '}
          <span className="tabular-nums">
            {done}/{total}
          </span>
        </span>
      </Link>
      <button
        type="button"
        aria-label="Hide setup reminder"
        title="Hide setup reminder"
        className="jobs-setup-chip__close"
        onClick={() => {
          try {
            window.localStorage.setItem(scopedJobsKey(SETUP_DISMISSED_KEY), '1');
          } catch {
            // The chip just comes back next visit.
          }
          setDismissed(true);
        }}
      >
        <X className="size-3" aria-hidden />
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
  const { pipeline, savedSearches, interviews, resume, activity, mailAwaiting, retry } =
    useJobsHomeData();
  const discover = useHomeDiscover({
    resumeId: resume.status === 'ready' ? (resume.data?.resume.id ?? null) : null,
    onSaved: retry,
  });

  const upcoming = useMemo(
    () => (interviews.status === 'ready' ? upcomingInterviews(interviews.data, now) : []),
    [interviews, now],
  );
  const readiness = resume.status === 'ready' ? resumeReadiness(resume.data?.resume ?? null) : null;
  const actionInput: HomeActionInput = {
    canPractice: gate(['learn']),
    hasInbox: gate(['jobs_inbox']),
    stages: pipeline.status === 'ready' ? pipeline.data.stages : null,
    followUps: pipeline.status === 'ready' ? pipeline.data.followUps : null,
    savedSearches: savedSearches.status === 'ready' ? savedSearches.data : null,
    interviews: interviews.status === 'ready' ? upcoming : null,
    unread,
    awaitingReplies: mailAwaiting,
    now,
  };
  const dismissedSet = useMemo(() => new Set(prefs.dismissedActions), [prefs.dismissedActions]);
  const actions = nextActions(actionInput, 3, dismissedSet);
  const dismissedCount = nextActions(actionInput, Infinity).filter((action) =>
    dismissedSet.has(action.id),
  ).length;
  // Only numbers that loaded: a pill never reads "— active" or "— strong fits".
  const statItems = useMemo<JobsStat[]>(() => {
    const applied7 = pipeline.status === 'ready' ? (pipeline.data.stages.appliedLast7 ?? 0) : null;
    const items: JobsStat[] = [];
    if (pipeline.status === 'ready') {
      items.push({
        id: 'active',
        label: 'active',
        value: pipeline.data.stages.active,
        title: 'Active roles in your tracker',
        icon: Kanban,
        hue: 'amber',
        to: JOBS_PATHS.pipeline,
      });
    }
    if (applied7 != null) {
      items.push({
        id: 'goal',
        label: 'applied in 7 days',
        value: applied7,
        title: 'Applications sent in the last 7 days, against your weekly goal',
        icon: Target,
        hue: applied7 >= prefs.weeklyGoal ? 'emerald' : 'orange',
        to: JOBS_PATHS.pipeline,
      });
    }
    if (interviews.status === 'ready') {
      items.push({
        id: 'interviews',
        label: upcoming.length === 1 ? 'interview' : 'interviews',
        value: upcoming.length,
        title: upcoming[0]?.title ?? 'Scheduled interviews',
        icon: CalendarCheck2,
        hue: 'violet',
        to: JOBS_PATHS.interviews,
      });
    }
    // Alert hits only mean something once a search is saved.
    if (savedSearches.status === 'ready' && savedSearches.data.total > 0) {
      items.push({
        id: 'alerts',
        label: 'new matches',
        value: savedSearches.data.withHits.reduce((sum, item) => sum + item.hitCount, 0),
        title: `New roles across ${savedSearches.data.total} saved ${savedSearches.data.total === 1 ? 'search' : 'searches'}`,
        icon: BellRing,
        hue: 'sky',
        to: JOBS_PATHS.search,
      });
    }
    if (resume.status === 'ready' && resume.data?.strongMatches != null) {
      items.push({
        id: 'matches',
        label: 'strong fits',
        value: resume.data.strongMatches,
        title: `Roles that match your résumé at ${STRONG_FIT_SCORE}% or more`,
        icon: Sparkles,
        hue: 'indigo',
        to: resumeMatchesPath(),
      });
    }
    return items;
  }, [pipeline, prefs.weeklyGoal, savedSearches, interviews.status, upcoming, resume]);
  const layout = useHomeLayout();
  const settling = [pipeline, savedSearches, interviews].some((tile) => tile.status === 'loading');
  const stale = [pipeline, savedSearches, interviews, resume, activity].some(
    (tile) => tile.status === 'ready' && tile.stale,
  );

  const grid = homeGridLayout(layout.visible);
  const cards: Record<HomeCardId, ReactNode> = {
    pipeline: (
      <PipelineCard
        key="pipeline"
        tile={pipeline}
        activity={activity}
        now={now}
        onRetry={retry}
        wide
        className={grid.spans.pipeline}
      />
    ),
    interviews: (
      <InterviewsCard
        key="interviews"
        tile={interviews}
        upcoming={upcoming}
        onRetry={retry}
        className={grid.spans.interviews}
      />
    ),
    resume: (
      <ResumeCard
        key="resume"
        tile={resume}
        readiness={readiness}
        onRetry={retry}
        className={grid.spans.resume}
      />
    ),
    alerts: (
      <SavedSearchesCard
        key="alerts"
        tile={savedSearches}
        onRetry={retry}
        className={grid.spans.alerts}
      />
    ),
    learn: <LearnCard key="learn" className={grid.spans.learn} />,
  };

  const cockpit = (
    <section aria-labelledby="jobs-home-your-search" className="jobs-home-section">
      <header className="jobs-home-section__head jobs-home-section__head--bar">
        <h2 id="jobs-home-your-search" className="jobs-home-section__title">
          Your search
        </h2>
        <div className="jobs-home-summary">
          {statItems.length > 0 ? (
            <FoldedStatPills label="Job search summary" items={statItems} max={3} />
          ) : settling ? (
            <div aria-hidden className="flex gap-1.5">
              <Skeleton className="h-16 flex-1 rounded-lg" />
              <Skeleton className="h-16 flex-1 rounded-lg" />
            </div>
          ) : null}
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
          <SetupChip />
          <span className="inline-flex shrink-0" {...tourAnchor(TOUR_ANCHORS.jobsNext)}>
            <NeedsAttentionMenu
              actions={actions}
              dismissedCount={dismissedCount}
              busy={settling}
              onDismiss={dismissAction}
              onRestore={restoreDismissedActions}
            />
          </span>
          <HomeCustomizeMenu layout={layout} />
          <MoreMenu iconOnly label="More Home actions" hue="sky">
            {(close) => (
              <>
                <MenuItem
                  icon={BarChart3}
                  hue="sky"
                  label="Weekly report"
                  hint="Your week in numbers, with CSV export"
                  close={close}
                  opensDialog
                  onClick={() => setReportOpen(true)}
                />
                <MenuItem
                  icon={KeyRound}
                  hue="amber"
                  label="AI providers"
                  hint="Connect OpenAI, Anthropic or Gemini"
                  to={`${JOBS_PATHS.settings}#ai-keys`}
                  close={close}
                />
              </>
            )}
          </MoreMenu>
        </div>
      </header>

      {stale ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-[calc(var(--radius)+0.25rem)] border border-[var(--jobs-hairline)] bg-panel px-3 py-2 text-[length:var(--fs-xs)] text-ink2"
        >
          <RefreshCw className="size-3.5 shrink-0 text-[var(--jh)]" aria-hidden />
          <span className="min-w-0 flex-1">
            Some cards could not refresh. Showing earlier data.
          </span>
          <button type="button" onClick={retry} className="jobs-card__link">
            Retry
          </button>
        </div>
      ) : null}

      <PrivateReminderLink />
      <HomeBattlePlanCard signedIn={signedIn} />

      {/* Six tracks on wide screens: the wide tracker takes four beside two
          stacked cards, and every later row splits evenly, so no card leaves a
          hole under a shorter neighbour. Two columns on tablets, one on phones. */}
      <div
        className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-stretch gap-3 lg:grid-cols-2 xl:grid-cols-6"
        {...tourAnchor(TOUR_ANCHORS.jobsCards)}
      >
        {layout.visible.length > 0 ? (
          grid.order.map((id) => cards[id])
        ) : (
          <p className="col-span-full flex flex-wrap items-center gap-2 rounded-[calc(var(--radius)+0.25rem)] border border-dashed border-[var(--jobs-hairline)] px-4 py-3 text-[length:var(--fs-xs)] text-ink3">
            Every Home card is hidden. Turn them back on from Customize.
            <button type="button" onClick={layout.reset} className="jobs-card__link">
              <RotateCcw className="size-3" aria-hidden />
              Show all cards
            </button>
          </p>
        )}
      </div>
    </section>
  );
  if (authLoading) {
    // Until the session is known, show only what is the same for everyone, so
    // a member never sees the visitor card (or the reverse) flash and swap.
    return (
      <JobsScrollFrame width="wide" innerClassName="jobs-home">
        <HomeSearchPanel stats={discover.stats} />
        <HomeDiscover data={discover} now={now} />
      </JobsScrollFrame>
    );
  }

  if (!signedIn) {
    const deviceRoles =
      pipeline.status === 'ready' &&
      pipeline.data.local &&
      pipeline.data.stages.active + pipeline.data.stages.closed > 0;
    return (
      <JobsScrollFrame innerClassName="jobs-home jobs-home--visitor">
        <div className="jobs-home-columns jobs-home-intro">
          <HomeSearchPanel stats={discover.stats} />
          <VisitorCard />
        </div>
        {deviceRoles ? (
          <PipelineCard tile={pipeline} activity={activity} now={now} onRetry={retry} />
        ) : null}
        <HomeDiscover data={discover} now={now} />
        <RoleShortcuts />
      </JobsScrollFrame>
    );
  }

  return (
    <JobsScrollFrame width="wide" innerClassName="jobs-home">
      <HomeSearchPanel stats={discover.stats} />
      {cockpit}
      <HomeDiscover data={discover} now={now} />
      {reportOpen ? (
        <Suspense fallback={null}>
          <WeeklyCareerReportDialog open={reportOpen} onClose={() => setReportOpen(false)} />
        </Suspense>
      ) : null}
    </JobsScrollFrame>
  );
}
