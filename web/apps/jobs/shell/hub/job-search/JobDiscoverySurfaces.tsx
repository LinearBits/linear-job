import { useId, useMemo, useRef, type KeyboardEvent, type ReactNode } from 'react';
import {
  BarChart3,
  BriefcaseBusiness,
  Building2,
  Globe,
  LayoutGrid,
  PieChart,
  Radar,
  ShieldCheck,
  Sparkles,
  WalletCards,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { displayMatchScore } from './matchExplain';
import type { JobsHue } from '@jobs/design/jobsHue';
import { ROLE_VISUALS } from '@jobs/design/roleVisuals';
import { roleLabel, type RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';
import { jobWorkMode } from '@jobs/shell/jobs/data/jobLocation';
import { STRONG_FIT_SCORE, isStrongFit } from '@jobs/shell/jobs/data/fitThresholds';
import type { Application, JobStats, JobSummary, MatchMap } from '@jobs/shell/jobs/data/jobsApi';
import { CompanyAvatar } from '../shared/hubUi';
import type { JobsFilterState } from './jobsFilterConstants';
import type { JobSearchSignals } from '@/store/user-prefs/jobSearchPrefs';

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
  icon: typeof BriefcaseBusiness;
}[] = [
  { id: 'jobs', label: 'Results', icon: BriefcaseBusiness },
  { id: 'insights', label: 'Insights', icon: BarChart3 },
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
  workModes: {
    remote: number;
    hybrid: number;
    onSite: number;
    unspecified: number;
  };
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

function percent(value: number, total: number): string {
  if (total === 0) return '0%';
  return `${Math.round((value / total) * 100)}%`;
}

function percentNumber(value: number, total: number): number {
  if (total === 0) return 0;
  return Math.round((value / total) * 100);
}

/** A single-tone horizontal bar: neutral track, accent fill. */
function Meter({ pct }: { pct: number }) {
  return (
    <div className="h-1.5 min-w-0 overflow-hidden rounded-full bg-panel2">
      <span
        className="block h-full rounded-full bg-accent transition-[width] duration-150 motion-reduce:transition-none"
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

function SignalRow({ label, value, total }: { label: string; value: number; total: number }) {
  const width = total > 0 && value > 0 ? Math.max(4, Math.round((value / total) * 100)) : 0;
  return (
    <div className="grid grid-cols-[7.5rem_minmax(0,1fr)_2.75rem] items-center gap-3">
      <span className="truncate text-[length:var(--fs-xs)] text-ink2">{label}</span>
      <Meter pct={width} />
      <span className="text-right text-[length:var(--fs-xs)] font-medium tabular-nums text-ink">
        {percent(value, total)}
      </span>
    </div>
  );
}

/** One figure in the insights strip: a small label over the number and its context. */
function InsightKpi({
  label,
  value,
  detail,
  icon: Icon,
  className,
}: {
  label: string;
  value: string;
  detail: string;
  icon: LucideIcon;
  className?: string;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5 px-4 py-3', className)}>
      <div className="flex items-center gap-1.5">
        <Icon className="size-3.5 shrink-0 text-ink3" aria-hidden />
        <p className="truncate text-[length:var(--fs-xs)] font-medium text-ink3">{label}</p>
      </div>
      <div className="flex min-w-0 items-baseline gap-2">
        <p className="text-xl font-semibold tabular-nums leading-none tracking-[-0.02em] text-ink">
          {value}
        </p>
        <p className="truncate text-[length:var(--fs-xs)] text-ink3">{detail}</p>
      </div>
    </div>
  );
}

/** An insights panel: a flat card with a small icon + title (and optional caption). */
function InsightPanel({
  title,
  caption,
  icon: Icon,
  children,
}: {
  title: string;
  caption?: string;
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <section className="jobs-card flex min-w-0 flex-col p-4">
      <h3 className="flex min-w-0 items-center gap-1.5 text-sm font-semibold leading-5 tracking-[-0.01em] text-ink">
        <Icon className="size-3.5 shrink-0 text-ink3" aria-hidden />
        <span className="truncate">{title}</span>
      </h3>
      {caption ? (
        <p className="mt-0.5 text-[length:var(--fs-xs)] leading-4 text-ink3">{caption}</p>
      ) : null}
      <div className="mt-3 min-w-0">{children}</div>
    </section>
  );
}

const KPI_COLUMNS: Record<number, string> = {
  1: 'sm:grid-cols-1',
  2: 'sm:grid-cols-2',
  3: 'sm:grid-cols-3',
  4: 'sm:grid-cols-4',
};

const WORK_MODE_HUES: Record<keyof JobDiscoveryInsightsModel['workModes'], JobsHue | null> = {
  remote: 'sky',
  hybrid: 'violet',
  onSite: 'amber',
  unspecified: null,
};

function WorkModeComposition({
  modes,
  total,
}: {
  modes: JobDiscoveryInsightsModel['workModes'];
  total: number;
}) {
  const segments = (
    [
      { key: 'remote', label: 'Remote', value: modes.remote },
      { key: 'hybrid', label: 'Hybrid', value: modes.hybrid },
      { key: 'onSite', label: 'On-site', value: modes.onSite },
      { key: 'unspecified', label: 'Not stated', value: modes.unspecified },
    ] as const
  ).filter((segment) => segment.value > 0 || segment.key !== 'unspecified');

  return (
    <div>
      <div
        className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-panel2"
        role="img"
        aria-label={`Work mode mix across ${total.toLocaleString()} roles`}
      >
        {total > 0 &&
          segments.map((segment) => {
            const hue = WORK_MODE_HUES[segment.key];
            return (
              <div
                key={segment.key}
                data-hue={hue ?? undefined}
                className={cn(
                  'h-full transition-[flex-grow] duration-150 first:rounded-l-full last:rounded-r-full',
                  hue ? 'bg-[var(--jh)]' : 'bg-edge',
                )}
                style={{ flexGrow: segment.value, flexBasis: 0 }}
                title={`${segment.label}: ${segment.value}`}
              />
            );
          })}
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2">
        {segments.map((segment) => {
          const hue = WORK_MODE_HUES[segment.key];
          return (
            <li
              key={segment.key}
              data-hue={hue ?? undefined}
              className="flex items-center gap-2 text-[length:var(--fs-xs)] text-ink"
            >
              <span className={cn('jobs-dot', !hue && 'jobs-dot--neutral')} aria-hidden />
              <span className="min-w-0 flex-1 truncate text-ink3">{segment.label}</span>
              <span className="font-medium tabular-nums">{percent(segment.value, total)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function RoleMix({ jobs }: { jobs: JobSummary[] }) {
  const counts = new Map<RoleCategory, number>();
  for (const job of jobs) {
    if (job.roleCategory) counts.set(job.roleCategory, (counts.get(job.roleCategory) ?? 0) + 1);
  }
  const rows = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);
  const top = rows[0]?.[1] ?? 0;
  if (rows.length === 0) {
    return <p className="text-[length:var(--fs-xs)] text-ink3">No role categories on this page.</p>;
  }
  return (
    <ul className="flex flex-col gap-2">
      {rows.map(([category, count]) => {
        const visual = ROLE_VISUALS[category];
        const Icon = visual?.icon ?? BriefcaseBusiness;
        return (
          <li
            key={category}
            className="grid grid-cols-[1.375rem_6.5rem_minmax(0,1fr)_2rem] items-center gap-2"
          >
            <Icon className="size-3.5 text-ink3" aria-hidden />
            <span className="truncate text-[length:var(--fs-xs)] text-ink2">
              {roleLabel(category)}
            </span>
            <Meter pct={top > 0 ? Math.max(6, (count / top) * 100) : 0} />
            <span className="text-right text-[length:var(--fs-xs)] font-medium tabular-nums text-ink">
              {count}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function TopCompanies({ jobs }: { jobs: JobSummary[] }) {
  const byCompany = new Map<string, { job: JobSummary; count: number }>();
  for (const job of jobs) {
    const key = job.companySlug || job.companyName;
    const entry = byCompany.get(key);
    if (entry) entry.count += 1;
    else byCompany.set(key, { job, count: 1 });
  }
  const rows = Array.from(byCompany.values())
    .sort((a, b) => b.count - a.count || a.job.companyName.localeCompare(b.job.companyName))
    .slice(0, 6);
  if (rows.length === 0) {
    return <p className="text-[length:var(--fs-xs)] text-ink3">No companies on this page.</p>;
  }
  return (
    <ul className="grid gap-y-2">
      {rows.map(({ job, count }) => (
        <li key={job.companySlug || job.companyName} className="flex min-w-0 items-center gap-2">
          <CompanyAvatar
            name={job.companyName}
            logoUrl={job.companyLogoUrl}
            slug={job.companySlug}
            className="h-7 w-7 rounded-md"
            initialsClassName="text-[11px]"
          />
          <span className="min-w-0 flex-1 truncate text-[length:var(--fs-xs)] font-medium text-ink">
            {job.companyName}
          </span>
          <span className="shrink-0 text-[length:var(--fs-xs)] tabular-nums text-ink3">
            {count}
          </span>
        </li>
      ))}
    </ul>
  );
}

const FOCUS_PRESETS: {
  id: string;
  label: string;
  detail: string;
  patch: Partial<JobsFilterState>;
  requiresResume?: boolean;
  icon: LucideIcon;
}[] = [
  {
    id: 'fit',
    label: 'Best fits',
    detail: '60%+ match',
    patch: { matchFloor: '60', sort: 'match' },
    requiresResume: true,
    icon: Sparkles,
  },
  {
    id: 'fresh',
    label: 'Fresh & credible',
    detail: 'Week · low risk',
    patch: { freshness: '7', ghostRisk: 'fresh', sort: 'fresh' },
    icon: ShieldCheck,
  },
  {
    id: 'remote',
    label: 'Remote',
    detail: 'Newest first',
    // The remote flag is set on every row; work_mode is often unset, so filtering
    // on it alone would hide most remote roles.
    patch: { remoteOnly: true, workMode: '', sort: 'fresh' },
    icon: Globe,
  },
  {
    id: 'salary',
    label: 'Salary leaders',
    detail: 'Highest pay',
    patch: { sort: 'salary' },
    icon: WalletCards,
  },
];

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
        icon: Sparkles,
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
      icon: ShieldCheck,
    },
    {
      label: 'In tracker',
      value: insights.savedJobs.toLocaleString(),
      detail: `${unreviewed.toLocaleString()} unreviewed`,
      icon: BriefcaseBusiness,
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
      icon: LayoutGrid,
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
        <InsightPanel title="Signal coverage" icon={Radar}>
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

        <InsightPanel title="Work-mode mix" icon={PieChart}>
          <WorkModeComposition modes={insights.workModes} total={total} />
        </InsightPanel>

        <InsightPanel title="Role mix" caption="Tech roles on this page" icon={BarChart3}>
          <RoleMix jobs={jobs} />
        </InsightPanel>

        <InsightPanel
          title="Hiring on this page"
          caption="Most open roles in these results"
          icon={Building2}
        >
          <TopCompanies jobs={jobs} />
        </InsightPanel>
      </div>
    </section>
  );
}
