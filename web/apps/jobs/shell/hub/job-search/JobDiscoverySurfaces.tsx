import { useId, useMemo, useRef, type KeyboardEvent } from 'react';
import {
  BarChart3Icon,
  BriefcaseBusinessIcon,
  Building2Icon,
  LayoutGridIcon,
  PieChartIcon,
  RadarIcon,
  ShieldCheckIcon,
  SparklesIcon,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { displayMatchScore } from './matchExplain';
import { jobWorkMode } from '@jobs/shell/jobs/data/jobLocation';
import { STRONG_FIT_SCORE, isStrongFit } from '@jobs/shell/jobs/data/fitThresholds';
import type { Application, JobStats, JobSummary, MatchMap } from '@jobs/shell/jobs/data/jobsApi';
import type { JobsFilterState } from './jobsFilterConstants';
import type { JobSearchSignals } from '@/store/user-prefs/jobSearchPrefs';
import {
  FOCUS_PRESETS,
  InsightKpi,
  InsightPanel,
  KPI_COLUMNS,
  RoleMix,
  SignalRow,
  TopCompanies,
  WorkModeComposition,
  percentNumber,
  type WorkModeCounts,
} from './JobDiscoveryInsightsParts';

/**
 * Browse or Insights. Board preferences moved to Learn's Profile → Jobs, so an
 * old `?panel=settings` link opens Browse.
 */
export type JobDiscoverySurface = 'jobs' | 'insights';

const JOB_DISCOVERY_PANEL_PARAM = 'panel';

/** Stable ids so each tab points at its panel and each panel back at its tab. */
export function jobDiscoveryTabId(surface: JobDiscoverySurface): string {
  return `job-discovery-tab-${surface}`;
}

export function jobDiscoveryPanelId(surface: JobDiscoverySurface): string {
  return `job-discovery-panel-${surface}`;
}

export function discoverySurfaceFromSearch(searchParams: URLSearchParams): JobDiscoverySurface {
  const panel = searchParams.get(JOB_DISCOVERY_PANEL_PARAM);
  if (panel === 'insights') return panel;
  return 'jobs';
}

export function discoverySurfaceToSearchParams(
  previous: URLSearchParams,
  surface: JobDiscoverySurface,
): URLSearchParams {
  const next = new URLSearchParams(previous);
  if (surface === 'jobs') next.delete(JOB_DISCOVERY_PANEL_PARAM);
  else next.set(JOB_DISCOVERY_PANEL_PARAM, surface);
  return next;
}

const TABS: {
  id: JobDiscoverySurface;
  label: string;
  icon: typeof BriefcaseBusinessIcon;
}[] = [
  { id: 'jobs', label: 'Results', icon: BriefcaseBusinessIcon },
  { id: 'insights', label: 'Insights', icon: BarChart3Icon },
];

export function JobDiscoveryTabs({
  value,
  onChange,
}: {
  value: JobDiscoverySurface;
  onChange: (value: JobDiscoverySurface, opts?: { replace?: boolean }) => void;
}) {
  const tabRefs = useRef<Partial<Record<JobDiscoverySurface, HTMLButtonElement | null>>>({});

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const currentIndex = TABS.findIndex((tab) => tab.id === value);
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (currentIndex + 1) % TABS.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (currentIndex - 1 + TABS.length) % TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = TABS.length - 1;
    }
    const next = nextIndex == null ? undefined : TABS[nextIndex];
    if (!next) return;
    event.preventDefault();
    // Roving through tabs is view-state, not navigation — replace so cycling
    // Browse/Insights doesn't push a history entry per keystroke.
    onChange(next.id, { replace: true });
    tabRefs.current[next.id]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label="Job discovery workspace"
      onKeyDown={onKeyDown}
      className="jobs-seg"
    >
      {TABS.map((tab) => {
        const Icon = tab.icon;
        const selected = value === tab.id;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              tabRefs.current[tab.id] = el;
            }}
            type="button"
            role="tab"
            id={jobDiscoveryTabId(tab.id)}
            aria-selected={selected}
            aria-controls={jobDiscoveryPanelId(tab.id)}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.id)}
            className="jobs-seg__btn justify-center"
          >
            <Icon className="jobs-seg__icon shrink-0" aria-hidden />
            <span className="sr-only sm:not-sr-only">{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export interface JobDiscoveryInsightsModel {
  sampledJobs: number;
  remoteJobs: number;
  salaryDisclosed: number;
  lowGhostRisk: number;
  freshThisWeek: number;
  freshAndCredible: number;
  scoredJobs: number;
  strongMatches: number;
  averageMatch: number | null;
  savedJobs: number;
  workModes: WorkModeCounts;
}

function jobTimestamp(job: JobSummary): number | null {
  const value = Date.parse(job.lastChangedAt || job.postedAt || job.firstSeenAt);
  return Number.isFinite(value) ? value : null;
}

export function buildJobDiscoveryInsights(
  jobs: JobSummary[],
  matches: MatchMap,
  applicationsByJob: Map<string, Application>,
  now = Date.now(),
): JobDiscoveryInsightsModel {
  // Postings with nothing to compare ("Needs review", 0) are not scored: counting
  // them as 0% dragged the average down and padded "Résumé scored".
  const scores = jobs
    .map((job) => displayMatchScore(matches[job.id] ?? null, job.matchScore ?? null))
    .filter((score): score is number => score != null);
  const modeCount = {
    remote: 0,
    hybrid: 0,
    onSite: 0,
    unspecified: 0,
  };

  jobs.forEach((job) => {
    const mode = jobWorkMode(job);
    if (mode === 'remote') modeCount.remote += 1;
    else if (mode === 'hybrid') modeCount.hybrid += 1;
    else if (mode === 'on_site') modeCount.onSite += 1;
    else modeCount.unspecified += 1;
  });

  return {
    sampledJobs: jobs.length,
    remoteJobs: modeCount.remote,
    salaryDisclosed: jobs.filter(
      (job) => typeof job.salaryMin === 'number' || typeof job.salaryMax === 'number',
    ).length,
    lowGhostRisk: jobs.filter((job) => job.ghostScore < 30).length,
    freshThisWeek: jobs.filter((job) => {
      const timestamp = jobTimestamp(job);
      return timestamp != null && now - timestamp <= 7 * 24 * 60 * 60 * 1000;
    }).length,
    freshAndCredible: jobs.filter((job) => {
      const timestamp = jobTimestamp(job);
      return job.ghostScore < 30 && timestamp != null && now - timestamp <= 7 * 24 * 60 * 60 * 1000;
    }).length,
    scoredJobs: scores.length,
    strongMatches: scores.filter(isStrongFit).length,
    averageMatch:
      scores.length > 0
        ? Math.round(scores.reduce((total, score) => total + score, 0) / scores.length)
        : null,
    savedJobs: jobs.filter((job) => applicationsByJob.has(job.id)).length,
    workModes: modeCount,
  };
}

export function JobDiscoveryInsights({
  jobs,
  stats,
  matches,
  applicationsByJob,
  hasActiveResume,
  scoring = false,
  signals,
  onApplyPreset,
}: {
  jobs: JobSummary[];
  stats: JobStats | null;
  matches: MatchMap;
  applicationsByJob: Map<string, Application>;
  hasActiveResume: boolean;
  /** Fit scores for this page are still on their way. */
  scoring?: boolean;
  signals: JobSearchSignals;
  onApplyPreset: (patch: Partial<JobsFilterState>) => void;
}) {
  const focusId = useId();
  const insights = useMemo(
    () => buildJobDiscoveryInsights(jobs, matches, applicationsByJob),
    [applicationsByJob, jobs, matches],
  );
  const total = insights.sampledJobs;
  const unreviewed = Math.max(0, total - insights.savedJobs);
  const visibleQualitySignals = [
    signals.salary && {
      label: 'Salary disclosed',
      value: insights.salaryDisclosed,
    },
    signals.match && {
      label: 'Résumé scored',
      value: insights.scoredJobs,
    },
    signals.freshness && {
      label: 'Updated this week',
      value: insights.freshThisWeek,
    },
    signals.ghostRisk && {
      label: 'Low ghost risk',
      value: insights.lowGhostRisk,
    },
  ].filter(Boolean) as { label: string; value: number }[];

  // Without a résumé there is no fit to count, so the tile waits rather than
  // showing "—"; an average shows only once something on the page was scored.
  const kpis = [
    signals.match &&
      hasActiveResume && {
        label: `Strong fits (${STRONG_FIT_SCORE}%+)`,
        value: insights.strongMatches.toLocaleString(),
        detail:
          insights.averageMatch != null
            ? `${insights.averageMatch}% average fit`
            : scoring
              ? 'Scoring this page'
              : 'No scored roles on this page',
        icon: SparklesIcon,
      },
    (signals.ghostRisk || signals.freshness) && {
      label: signals.ghostRisk ? 'Fresh & credible' : 'Fresh this week',
      value: (signals.ghostRisk
        ? insights.freshAndCredible
        : insights.freshThisWeek
      ).toLocaleString(),
      detail: `${percentNumber(
        signals.ghostRisk ? insights.freshAndCredible : insights.freshThisWeek,
        total,
      )}% of page`,
      icon: ShieldCheckIcon,
    },
    {
      label: 'In tracker',
      value: insights.savedJobs.toLocaleString(),
      detail: `${unreviewed.toLocaleString()} unreviewed`,
      icon: BriefcaseBusinessIcon,
    },
  ].filter(Boolean) as {
    label: string;
    value: string;
    detail: string;
    icon: LucideIcon;
  }[];

  const cells = [
    {
      label: 'Roles on this page',
      value: total.toLocaleString(),
      detail: stats ? `of ${stats.activeTotal.toLocaleString()} open` : 'in these results',
      icon: LayoutGridIcon,
    },
    ...kpis,
  ];

  return (
    <section
      role="tabpanel"
      id={jobDiscoveryPanelId('insights')}
      aria-labelledby={jobDiscoveryTabId('insights')}
      tabIndex={0}
      className="flex flex-col gap-3 focus-visible:outline-none"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold leading-5 tracking-[-0.01em] text-ink">
            Page pulse
          </h2>
          <p className="text-[length:var(--fs-xs)] text-ink3">
            Signals from {total.toLocaleString()} roles on this page
            {stats ? ` · ${stats.activeTotal.toLocaleString()} open across Jobs` : ''}
          </p>
        </div>
        <div
          role="group"
          aria-labelledby={focusId}
          className="flex min-w-0 flex-wrap items-center gap-1.5"
        >
          <h3 id={focusId} className="text-[length:var(--fs-xs)] font-medium text-ink3">
            Focus lanes
          </h3>
          {FOCUS_PRESETS.map((preset) => {
            const disabled = Boolean(preset.requiresResume && !hasActiveResume);
            const PresetIcon = preset.icon;
            return (
              <button
                tabIndex={disabled ? -1 : 0}
                key={preset.id}
                type="button"
                disabled={disabled}
                title={disabled ? 'Résumé required' : preset.detail}
                onClick={() => onApplyPreset(preset.patch)}
                className="inline-flex h-7 items-center gap-1.5 rounded-full border border-edge bg-panel px-2.5 text-[length:var(--fs-xs)] font-medium text-ink2 transition-colors hover:border-edge2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <PresetIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
                {preset.label}
                <span className="sr-only">
                  {disabled ? ' (résumé required)' : ` (${preset.detail})`}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div
        className={cn(
          'jobs-card grid grid-cols-2 overflow-hidden p-0',
          KPI_COLUMNS[cells.length] ?? 'sm:grid-cols-4',
        )}
      >
        {cells.map((cell, index) => (
          <InsightKpi
            key={cell.label}
            {...cell}
            className={cn(
              'border-[var(--jobs-hairline)]',
              index % 2 === 1 && 'border-l',
              index >= 2 && 'max-sm:border-t',
              index > 0 && 'sm:border-l',
            )}
          />
        ))}
      </div>

      <div className="grid items-stretch gap-3 md:grid-cols-2 xl:grid-cols-4">
        <InsightPanel title="Signal coverage" icon={RadarIcon}>
          {visibleQualitySignals.length > 0 ? (
            <div className="flex flex-col gap-2.5">
              {visibleQualitySignals.map((signal) => (
                <SignalRow key={signal.label} {...signal} total={total} />
              ))}
            </div>
          ) : (
            <p className="text-[length:var(--fs-xs)] text-ink3">
              Signals hidden — turn them on in Profile → Jobs.
            </p>
          )}
        </InsightPanel>

        <InsightPanel title="Work-mode mix" icon={PieChartIcon}>
          <WorkModeComposition modes={insights.workModes} total={total} />
        </InsightPanel>

        <InsightPanel title="Role mix" caption="Tech roles on this page" icon={BarChart3Icon}>
          <RoleMix jobs={jobs} />
        </InsightPanel>

        <InsightPanel
          title="Hiring on this page"
          caption="Most open roles in these results"
          icon={Building2Icon}
        >
          <TopCompanies jobs={jobs} />
        </InsightPanel>
      </div>
    </section>
  );
}
