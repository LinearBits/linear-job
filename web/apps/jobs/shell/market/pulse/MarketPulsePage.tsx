import { useEffect, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Briefcase,
  Building2,
  Gauge,
  Globe2,
  RefreshCw,
  Search,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { Notice, Skeleton } from '@linearbits/design/components';
import { useVisibleRevalidation } from '@jobs/shell/market/useVisibleRevalidation';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { Button } from '@linearbits/shared/ui/formControls';
import { relativeTime } from '@linearbits/shared/ui';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { JOBS_COUNTRY } from '@jobs/hooks/useJobsNavigation';
import { jobSearchPath } from '../marketPaths';
import { trackMarket } from '../marketAnalytics';
import {
  MarketCard,
  MarketCardLink,
  WindowDropdown,
  formatCount,
  formatShare,
  marketViewPanelProps,
  type MarketViewPanel,
} from '../marketUi';
import { JobsCommandRow, JobsLiveDot, type JobsStat } from '@jobs/design/components/JobsCommandRow';
import {
  FoldedStatPills,
  MenuItem,
  MenuLabel,
  MoreMenu,
} from '@jobs/shell/hub/shared/JobsCondense';
import { roleLabel, type RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';
import { skillLabel } from '@jobs/shell/jobs/data/skillSpans';
import { getGlobalMarketTrends, type GlobalMarketTrends } from '@jobs/shell/jobs/data/featuresApi';
import {
  getMarketPulse,
  isPulseWindow,
  type MarketPulse,
  type PulseWindow,
} from './marketPulseApi';
import { PulseRoles } from './PulseRoles';
import { PulseCompanies } from './PulseCompanies';
import { PulseSkills } from './PulseSkills';
import { PulseComp } from './PulseComp';
import { SkillWatchlist, useWatchedSkills } from './SkillWatchlist';

const DEFAULT_WINDOW: PulseWindow = '7d';
const PULSE_REFRESH_MS = 10 * 60_000;
const WINDOW_OPTIONS = [
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
] as const satisfies readonly { value: PulseWindow; label: string }[];

const WINDOW_DAYS: Record<PulseWindow, number> = { '7d': 7, '30d': 30 };

/** Trending skills listed before "Show more", so the card matches its neighbours. */
const SKILLS_SHOWN = 10;

type Load =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; pulse: MarketPulse; refreshing: boolean; stale: boolean };

function PulseSkeleton() {
  return (
    <div
      className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3"
      role="status"
      aria-label="Loading the hiring pulse"
    >
      <Skeleton className="h-80 rounded-xl" />
      <Skeleton className="h-80 rounded-xl" />
      <Skeleton className="h-80 rounded-xl max-xl:hidden" />
    </div>
  );
}

function topRole(pulse: MarketPulse): string | null {
  const entries = Object.entries(pulse.newRoles.byRole) as [RoleCategory, number][];
  const [best] = entries.sort((a, b) => b[1] - a[1]);
  return best ? roleLabel(best[0]) : null;
}

function tenths(value: number): number {
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : 0;
}

/** "+4.2%" / "−1.3%"; anything that rounds to zero (or isn't a number) reads "0.0%". */
function signedPct(value: number): string {
  const rounded = tenths(value);
  if (rounded === 0) return '0.0%';
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded).toFixed(1)}%`;
}

/** Whole-percent growth: "+12%", "−4%", "0%" (never "-0%"). */
function signedWholePct(value: number): string {
  const rounded = Number.isFinite(value) ? Math.round(value) : 0;
  if (rounded === 0) return '0%';
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded)}%`;
}

/** The pulse's headline numbers as quiet command-row stat pills. */
function pulseStats(
  pulse: MarketPulse,
  days: number,
  trends: GlobalMarketTrends | null,
): JobsStat[] {
  const leadRole = topRole(pulse);
  const market = pulse.country || 'every market';
  const stats: JobsStat[] = [
    {
      id: 'new',
      label: 'new',
      value: formatCount(pulse.newRoles.total),
      hue: 'emerald',
      icon: Sparkles,
      title: `Posted in the last ${days} days${leadRole ? ` · most in ${leadRole}` : ''}`,
    },
    {
      id: 'open',
      label: 'open',
      value: formatCount(pulse.openRoles.total),
      hue: 'teal',
      icon: Briefcase,
      title: `Accepting applications in ${market}`,
    },
    {
      id: 'remote',
      label: 'remote',
      value: formatShare(pulse.remoteShare),
      hue: 'sky',
      icon: Globe2,
      to: jobSearchPath({ remote: 'true' }),
      title: 'See remote roles',
    },
    {
      id: 'pay',
      label: 'pay ranges',
      value: formatCount(pulse.compSample),
      hue: 'violet',
      icon: Wallet,
      to: JOBS_PATHS.salaries,
      title: 'Complete USD ranges, last 6 months · open Salaries',
    },
  ];
  if (trends) {
    stats.push({
      id: 'velocity',
      label: 'velocity',
      value: signedPct(trends.velocityDeltaPct),
      hue: tenths(trends.velocityDeltaPct) >= 0 ? 'orange' : 'rose',
      icon: Gauge,
      title: `Hiring velocity vs. the ${trends.windowDays} days before, every market`,
    });
  }
  return stats;
}

function PulseBody({
  pulse,
  days,
  trends,
  isWatched,
  onToggleWatch,
}: {
  pulse: MarketPulse;
  days: number;
  trends: GlobalMarketTrends | null;
  isWatched: (skill: string) => boolean;
  onToggleWatch: (skill: string) => void;
}) {
  const hasSkills = pulse.trendingSkills.length > 0;
  const surgingSkills = pulse.trendingSkills.filter((s) => (s.delta ?? 0) > 0);
  const unwatchedSurging = surgingSkills.filter((s) => !isWatched(s.skill)).slice(0, 3);
  const watchedTrendingCount = pulse.trendingSkills.filter((s) => isWatched(s.skill)).length;
  const [allSkills, setAllSkills] = useState(false);
  const shownSkills = allSkills
    ? pulse.trendingSkills
    : pulse.trendingSkills.slice(0, SKILLS_SHOWN);
  const hiddenSkills = pulse.trendingSkills.length - shownSkills.length;
  // The pulse already ranks this market's skills: no second, differently
  // counted list of the same thing. Hubs alone sit beside Pay by role.
  const trendsShowSkills = !hasSkills || (trends?.country ?? '') !== pulse.country;
  const hubsBesidePay = Boolean(trends) && !trendsShowSkills;
  return (
    // Three columns on wide screens: categories, employers and skills side by
    // side, then pay (two tracks) beside the hiring hubs. Two on tablets, where
    // `dense` lets the hubs fill the hole the full-width pay card leaves.
    <div className="grid items-stretch gap-3 lg:grid-cols-2 lg:[grid-auto-flow:row_dense] xl:grid-cols-3">
      {hasSkills ? (
        <div
          data-testid="market-pulse-momentum-bar"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-[length:var(--fs-xs)] text-ink2 lg:col-span-2 xl:col-span-3"
        >
          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span className="jobs-dot jobs-dot--good" aria-hidden />
            <strong className="font-semibold text-ink">Skill momentum:</strong>
            <span>
              {surgingSkills.length > 0
                ? `${surgingSkills.length} rising (${skillLabel(surgingSkills[0]!.skill)} leads)`
                : 'Steady demand across tracked skills'}
              {watchedTrendingCount > 0
                ? ` · ${watchedTrendingCount} on your watchlist active`
                : ''}
            </span>
          </span>
          {unwatchedSurging.length > 0 ? (
            <button
              type="button"
              data-testid="pulse-watch-top-surging"
              onClick={() => {
                for (const item of unwatchedSurging) {
                  onToggleWatch(item.skill);
                }
              }}
              className="jobs-card__link"
            >
              Star rising skills ({unwatchedSurging.length})
            </button>
          ) : null}
        </div>
      ) : null}
      <MarketCard
        title="Roles by category"
        caption={`Open now vs. posted in the last ${days} days.`}
        className={hasSkills ? undefined : 'xl:col-span-2'}
      >
        <PulseRoles pulse={pulse} days={days} />
      </MarketCard>
      <MarketCard
        title="Who is hiring"
        caption={`Most tech roles posted in the last ${days} days.`}
        action={<MarketCardLink to={JOBS_PATHS.companies}>All companies</MarketCardLink>}
      >
        <PulseCompanies companies={pulse.topHiring} days={days} />
      </MarketCard>
      {hasSkills ? (
        <MarketCard
          title="Trending skills"
          caption={`Roles naming the skill, ± vs. the ${days} days before.`}
        >
          <PulseSkills
            skills={shownSkills}
            days={days}
            isWatched={isWatched}
            onToggleWatch={onToggleWatch}
          />
          {hiddenSkills > 0 || allSkills ? (
            <button
              type="button"
              aria-expanded={allSkills}
              onClick={() => setAllSkills((open) => !open)}
              className="jobs-card__link mt-3 w-fit"
            >
              {allSkills ? 'Show fewer' : `Show ${hiddenSkills} more`}
            </button>
          ) : null}
        </MarketCard>
      ) : null}
      <MarketCard
        title="Pay by role"
        caption={`Yearly median and middle 50% · ${formatCount(pulse.compSample)} USD ranges, last 6 months.`}
        className={cn('lg:col-span-2', !hubsBesidePay && 'xl:col-span-3')}
        action={<MarketCardLink to={JOBS_PATHS.salaries}>Salaries</MarketCardLink>}
      >
        <PulseComp comp={pulse.compByRole} />
      </MarketCard>
      {!hasSkills ? (
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 px-1 text-[length:var(--fs-xs,0.75rem)] text-ink3 lg:col-span-2 xl:col-span-3">
          <span className="font-medium text-ink2">No trending skills yet</span>
          <span>A skill shows once at least 3 new roles in the last {days} days name it.</span>
        </p>
      ) : null}
      {trends ? (
        <GlobalTrendsCard
          trends={trends}
          showSkills={trendsShowSkills}
          className={trendsShowSkills ? 'lg:col-span-2 xl:col-span-3' : ''}
        />
      ) : null}
    </div>
  );
}

/**
 * Every market at once: fastest-rising skills beside the busiest hiring hubs.
 * Shown alone (no pulse, so no stat pills), it also carries the velocity.
 */
function GlobalTrendsCard({
  trends,
  showVelocity = false,
  showSkills = true,
  className,
}: {
  trends: GlobalMarketTrends;
  /** Shown alone (no pulse): the velocity and remote share the pills would carry. */
  showVelocity?: boolean;
  showSkills?: boolean;
  /** Grid placement; the hubs-only card sits in one column beside Pay by role. */
  className?: string | undefined;
}) {
  // Hubs alone beside Pay by role fill its height; beside skills eight is plenty.
  const hubCount = showSkills ? 8 : 12;
  const hubs = (
    <div>
      <h3 className="mb-2 text-[length:var(--fs-xs,0.75rem)] font-medium text-ink3">
        Top hiring hubs
      </h3>
      {trends.topHubs.length === 0 ? (
        <p className="text-[length:var(--fs-xs,0.75rem)] text-ink3">No country hubs yet.</p>
      ) : (
        <ul className="divide-y divide-[var(--jobs-hairline)] text-[length:var(--fs-xs,0.75rem)]">
          {trends.topHubs.slice(0, hubCount).map((h) => (
            <li
              key={h.country}
              className="flex items-center justify-between gap-2 py-1.5 first:pt-0 last:pb-0"
            >
              <span className="truncate font-medium text-ink">{h.country}</span>
              <span className="shrink-0 tabular-nums text-ink3">
                {formatCount(h.activeJobs)} open · {Math.round(h.remoteShare)}% remote
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
  return (
    <MarketCard
      title={showSkills ? 'Rising skills & hiring hubs' : 'Where tech roles are'}
      caption={
        showSkills
          ? trends.country
            ? `Skills in ${trends.country}, last ${trends.windowDays} days · hubs across every market.`
            : `Every market, last ${trends.windowDays} days.`
          : `Open tech roles by country, every market.`
      }
      className={className}
    >
      <dl className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-[length:var(--fs-xs,0.75rem)] tabular-nums">
        {showVelocity ? (
          <div className="flex items-baseline gap-1.5">
            <dt className="text-ink3">Velocity</dt>
            <dd
              className={cn(
                'font-semibold',
                tenths(trends.velocityDeltaPct) > 0
                  ? 'text-good'
                  : tenths(trends.velocityDeltaPct) < 0
                    ? 'text-bad'
                    : 'text-ink3',
              )}
            >
              {signedPct(trends.velocityDeltaPct)}
            </dd>
          </div>
        ) : null}
        {showVelocity ? (
          <div className="flex items-baseline gap-1.5">
            <dt className="text-ink3">Remote</dt>
            <dd className="font-semibold text-ink">{Math.round(trends.remoteSharePct)}%</dd>
          </div>
        ) : null}
        <div className="flex items-baseline gap-1.5">
          <dt className="text-ink3">New roles listing pay</dt>
          <dd className="font-semibold text-ink">{Math.round(trends.salaryDisclosurePct)}%</dd>
        </div>
      </dl>
      <div
        className={cn(
          'grid gap-4 border-t border-[var(--jobs-hairline)] pt-3',
          showSkills && 'md:grid-cols-2',
        )}
      >
        {showSkills ? (
          <div>
            <h3 className="mb-2 text-[length:var(--fs-xs,0.75rem)] font-medium text-ink3">
              Fastest-rising skills
            </h3>
            {trends.risingSkills.length === 0 ? (
              <p className="text-[length:var(--fs-xs,0.75rem)] text-ink3">
                Not enough history yet.
              </p>
            ) : (
              <ul className="flex flex-wrap gap-1">
                {trends.risingSkills.slice(0, 8).map((s) => (
                  <li key={s.skill} className="jobs-tag max-w-full gap-1.5">
                    <span className="truncate">{skillLabel(s.skill)}</span>
                    <span className="tabular-nums text-ink3">
                      {formatCount(s.recentCount)}
                      <span className="sr-only"> new roles</span>
                    </span>
                    {s.priorCount > 0 ? (
                      <span
                        className={cn(
                          'tabular-nums',
                          Math.round(s.growthPct) > 0
                            ? 'text-good'
                            : Math.round(s.growthPct) < 0
                              ? 'text-bad'
                              : 'text-ink3',
                        )}
                      >
                        {signedWholePct(s.growthPct)}
                      </span>
                    ) : (
                      <span className="text-ink3">
                        new<span className="sr-only">: none in the window before</span>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
        {hubs}
      </div>
    </MarketCard>
  );
}

/** Secondary links and "how is this counted?" behind one More pill. */
function PulseMore({ market }: { market: string }) {
  return (
    <MoreMenu hue="sky" width={300} className="jobs-cmd-phone-icon">
      {(close) => (
        <>
          <MenuLabel>Go to</MenuLabel>
          <MenuItem
            icon={Wallet}
            hue="emerald"
            label="Salaries"
            hint="Pay by role, title and seniority"
            to={JOBS_PATHS.salaries}
            close={close}
          />
          <MenuItem
            icon={Building2}
            hue="teal"
            label="Companies hiring"
            hint="Every employer with open tech roles"
            to={JOBS_PATHS.companies}
            close={close}
          />
          <MenuLabel>How it’s counted</MenuLabel>
          <div className="flex flex-col gap-1.5 px-2 pb-1.5 text-[length:var(--fs-xs,0.75rem)] leading-relaxed text-ink2">
            <p>
              From the visible tech roles on Jobs in {market}. “New” means posted (or first seen) in
              the window; each role counts once, in one discipline read from its title.
            </p>
            <p>Hourly pay is annualized at 2,080 hours; currencies are never mixed.</p>
          </div>
        </>
      )}
    </MoreMenu>
  );
}

/** Tech-hiring pulse: what the roles we track say about the market right now. */
export function MarketPulsePage({
  country = JOBS_COUNTRY,
  views,
  viewPanel,
}: {
  country?: string;
  /** The Trends ⇄ Salaries switch, shown in this page's command row. */
  views?: ReactNode;
  /** The tab panel `views` controls: this page's body below the command row. */
  viewPanel?: MarketViewPanel;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get('window');
  const pulseWindow: PulseWindow = isPulseWindow(requested) ? requested : DEFAULT_WINDOW;
  const [reload, setReload] = useState(0);
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [trends, setTrends] = useState<GlobalMarketTrends | null>(null);
  const markRead = useVisibleRevalidation(PULSE_REFRESH_MS, () => setReload((value) => value + 1));
  const watch = useWatchedSkills();

  useEffect(() => {
    const controller = new AbortController();
    markRead();
    setLoad((current) =>
      current.status === 'ready' ? { ...current, refreshing: true } : { status: 'loading' },
    );
    const failed = () => {
      if (controller.signal.aborted) return;
      setLoad((current) =>
        current.status === 'ready'
          ? { ...current, refreshing: false, stale: true }
          : { status: 'error' },
      );
    };
    getMarketPulse(pulseWindow, controller.signal, country).then((result) => {
      if (controller.signal.aborted) return;
      if (result.ok) {
        setLoad({ status: 'ready', pulse: result.data, refreshing: false, stale: false });
      } else {
        failed();
      }
    }, failed);
    void Promise.resolve(getGlobalMarketTrends(WINDOW_DAYS[pulseWindow], country))
      .then((t) => {
        if (!controller.signal.aborted) setTrends(t ?? null);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [country, markRead, pulseWindow, reload]);

  const changeWindow = (next: PulseWindow) => {
    trackMarket('pulse_window');
    setSearchParams(
      (current) => {
        const params = new URLSearchParams(current);
        if (next === DEFAULT_WINDOW) params.delete('window');
        else params.set('window', next);
        return params;
      },
      { replace: true },
    );
  };

  // Captions follow the pulse on screen, which keeps the old window while a new one loads.
  const days = WINDOW_DAYS[load.status === 'ready' ? load.pulse.window : pulseWindow];
  const updated = load.status === 'ready' ? relativeTime(load.pulse.generatedAt) : '';
  const ready = load.status === 'ready' ? load : null;
  const pulse = ready?.pulse ?? null;
  const market = pulse?.country || 'every market';
  // One plain purpose line, there from the first paint; the market and the
  // freshness join it once the pulse is in.
  const subtitle = (
    <>
      {pulse?.country ? (
        <>
          Tech hiring in <span className="font-semibold text-ink2">{pulse.country}</span>
          {pulse.allMarketsOpen > pulse.openRoles.total
            ? ` · ${formatCount(pulse.allMarketsOpen)} open across all markets`
            : ''}
        </>
      ) : (
        'Who is hiring for tech roles, and for what'
      )}
      {updated ? ` · Updated ${updated}` : ''}
    </>
  );

  return (
    <div
      className="space-y-3"
      onClickCapture={(event) => {
        if ((event.target as Element).closest('.jobs-stat[href*="remote=true"]')) {
          trackMarket('drilldown_remote');
        }
      }}
    >
      <JobsCommandRow
        title="Market & Salaries"
        hue="sky"
        headingLevel={2}
        status={
          ready?.refreshing ? (
            <span role="status" className="jobs-live" data-tone="warn">
              <RefreshCw className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
              Updating…
            </span>
          ) : ready && !ready.stale ? (
            <JobsLiveDot />
          ) : null
        }
        subtitle={subtitle}
        stats={
          pulse && pulse.openRoles.total > 0 ? (
            <FoldedStatPills
              label="Hiring pulse summary"
              items={pulseStats(pulse, days, trends)}
              max={3}
            />
          ) : null
        }
        views={views}
        actions={
          <>
            <WindowDropdown
              label="Window"
              options={WINDOW_OPTIONS}
              value={pulseWindow}
              onChange={changeWindow}
            />
            <SkillWatchlist
              watched={watch.watched}
              skills={pulse?.trendingSkills ?? null}
              days={days}
              onRemove={watch.toggle}
            />
            <PulseMore market={market} />
            <Link to={jobSearchPath({})} className="jobs-btn-hue jobs-cmd-phone-icon">
              <Search className="size-3.5" aria-hidden />
              <span className="jobs-cmd-phone-icon__label">Browse roles</span>
            </Link>
          </>
        }
      />

      <div className="space-y-3" {...marketViewPanelProps(viewPanel)}>
        {load.status === 'loading' ? <PulseSkeleton /> : null}
        {load.status === 'ready' && load.stale ? (
          <Notice
            compact
            badge="Not refreshed"
            badgeTone="warning"
            title="Showing the last pulse that loaded"
            actions={
              <Button variant="ghost" size="xs" onClick={() => setReload((n) => n + 1)}>
                <RefreshCw className="size-3.5" aria-hidden />
                Retry
              </Button>
            }
          />
        ) : null}
        {load.status === 'error' ? (
          <Notice
            badge="Unavailable"
            badgeTone="warning"
            title="The hiring pulse didn’t load"
            description="Your searches and tracker are unaffected. Try again in a moment."
            actions={
              <Button variant="ghost" size="sm" onClick={() => setReload((n) => n + 1)}>
                <RefreshCw className="size-3.5" aria-hidden />
                Try again
              </Button>
            }
          />
        ) : null}
        {pulse && pulse.openRoles.total === 0 ? (
          <div className="jobs-card flex min-w-0 flex-col">
            <JobsEmptyState
              art="chart"
              title="No open tech roles yet"
              hint="The pulse fills in as soon as tech postings are imported."
            />
          </div>
        ) : null}
        {pulse && pulse.openRoles.total > 0 ? (
          <PulseBody
            pulse={pulse}
            days={days}
            trends={trends}
            isWatched={watch.isWatched}
            onToggleWatch={watch.toggle}
          />
        ) : trends && load.status !== 'loading' ? (
          <GlobalTrendsCard trends={trends} showVelocity className="lg:col-span-3" />
        ) : null}
      </div>
    </div>
  );
}
