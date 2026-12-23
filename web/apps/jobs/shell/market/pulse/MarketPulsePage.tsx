import { useRef, useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { RefreshCwIcon, SearchIcon } from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { Notice } from '@linearbits/design/components';
import { useVisibleRevalidation } from '@jobs/shell/market/useVisibleRevalidation';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { Button } from '@linearbits/shared/ui/formControls';
import { relativeTime } from '@linearbits/shared/ui';
import { JOBS_COUNTRY } from '@jobs/hooks/useJobsNavigation';
import { jobSearchPath } from '../marketPaths';
import { trackMarket } from '../marketAnalytics';
import {
  WindowDropdown,
  formatCount,
  marketViewPanelProps,
  type MarketViewPanel,
} from '../marketUi';
import { JobsCommandRow, JobsLiveDot } from '@jobs/design/components/JobsCommandRow';
import { FoldedStatPills } from '@jobs/shell/hub/shared/JobsCondense';
import { getGlobalMarketTrends } from '@jobs/shell/jobs/data/featuresApi';
import {
  getMarketPulse,
  isPulseWindow,
  type MarketPulse,
  type PulseWindow,
} from './marketPulseApi';
import {
  GlobalTrendsCard,
  PulseBody,
  PulseMore,
  PulseSkeleton,
  pulseStats,
} from './MarketPulseBody';
import { SkillWatchlist, useWatchedSkills } from './SkillWatchlist';

const DEFAULT_WINDOW: PulseWindow = '7d';
const PULSE_REFRESH_MS = 10 * 60_000;
const WINDOW_OPTIONS = [
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
] as const satisfies readonly { value: PulseWindow; label: string }[];

const WINDOW_DAYS: Record<PulseWindow, number> = { '7d': 7, '30d': 30 };

type Load =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; pulse: MarketPulse; refreshing: boolean; stale: boolean };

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
  const { queryClient } = useAppRuntime();
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get('window');
  const pulseWindow: PulseWindow = isPulseWindow(requested) ? requested : DEFAULT_WINDOW;
  const [reload, setReload] = useState(0);
  const markRead = useVisibleRevalidation(PULSE_REFRESH_MS, () => setReload((value) => value + 1));
  const watch = useWatchedSkills();

  const pulseQuery = useQuery(
    {
      queryKey: ['jobs', 'marketPulse', country, pulseWindow, reload],
      staleTime: 0,
      placeholderData: keepPreviousData,
      queryFn: async ({ signal }): Promise<MarketPulse> => {
        markRead();
        const result = await getMarketPulse(pulseWindow, signal, country);
        if (!result.ok) throw new Error('Market pulse unavailable');
        return result.data;
      },
    },
    queryClient,
  );
  const trendsQuery = useQuery(
    {
      queryKey: ['jobs', 'globalMarketTrends', country, pulseWindow, reload],
      staleTime: 0,
      placeholderData: keepPreviousData,
      queryFn: async () => (await getGlobalMarketTrends(WINDOW_DAYS[pulseWindow], country)) ?? null,
    },
    queryClient,
  );

  const lastPulseRef = useRef<MarketPulse | undefined>(undefined);
  if (pulseQuery.data !== undefined) lastPulseRef.current = pulseQuery.data;
  const lastTrendsRef = useRef(trendsQuery.data ?? null);
  if (trendsQuery.data !== undefined) lastTrendsRef.current = trendsQuery.data;

  const displayedPulse = pulseQuery.data ?? lastPulseRef.current;
  const load: Load = displayedPulse
    ? {
        status: 'ready',
        pulse: displayedPulse,
        refreshing: pulseQuery.isFetching,
        stale: pulseQuery.isError,
      }
    : pulseQuery.isError
      ? { status: 'error' }
      : { status: 'loading' };
  const trends = trendsQuery.data ?? lastTrendsRef.current;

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
              <RefreshCwIcon
                className="size-3 animate-spin motion-reduce:animate-none"
                aria-hidden
              />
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
              <SearchIcon className="size-3.5" aria-hidden />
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
                <RefreshCwIcon className="size-3.5" aria-hidden />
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
                <RefreshCwIcon className="size-3.5" aria-hidden />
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
