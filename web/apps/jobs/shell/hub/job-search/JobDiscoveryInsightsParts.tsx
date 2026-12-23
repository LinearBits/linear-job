import type { ReactNode } from 'react';
import {
  BriefcaseBusinessIcon,
  GlobeIcon,
  ShieldCheckIcon,
  SparklesIcon,
  WalletCardsIcon,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { JobsHue } from '@jobs/design/jobsHue';
import { ROLE_VISUALS } from '@jobs/design/roleVisuals';
import { roleLabel, type RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';
import type { JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import { CompanyAvatar } from '../shared/hubUi';
import type { JobsFilterState } from './jobsFilterConstants';

export interface WorkModeCounts {
  remote: number;
  hybrid: number;
  onSite: number;
  unspecified: number;
}

export function percent(value: number, total: number): string {
  if (total === 0) return '0%';
  return `${Math.round((value / total) * 100)}%`;
}

export function percentNumber(value: number, total: number): number {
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

export function SignalRow({
  label,
  value,
  total,
}: {
  label: string;
  value: number;
  total: number;
}) {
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
export function InsightKpi({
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
export function InsightPanel({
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

export const KPI_COLUMNS: Record<number, string> = {
  1: 'sm:grid-cols-1',
  2: 'sm:grid-cols-2',
  3: 'sm:grid-cols-3',
  4: 'sm:grid-cols-4',
};

const WORK_MODE_HUES: Record<keyof WorkModeCounts, JobsHue | null> = {
  remote: 'sky',
  hybrid: 'violet',
  onSite: 'amber',
  unspecified: null,
};

export function WorkModeComposition({ modes, total }: { modes: WorkModeCounts; total: number }) {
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

export function RoleMix({ jobs }: { jobs: JobSummary[] }) {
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
        const Icon = visual?.icon ?? BriefcaseBusinessIcon;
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

export function TopCompanies({ jobs }: { jobs: JobSummary[] }) {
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

export const FOCUS_PRESETS: {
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
    icon: SparklesIcon,
  },
  {
    id: 'fresh',
    label: 'Fresh & credible',
    detail: 'Week · low risk',
    patch: { freshness: '7', ghostRisk: 'fresh', sort: 'fresh' },
    icon: ShieldCheckIcon,
  },
  {
    id: 'remote',
    label: 'Remote',
    detail: 'Newest first',
    // The remote flag is set on every row; work_mode is often unset, so filtering
    // on it alone would hide most remote roles.
    patch: { remoteOnly: true, workMode: '', sort: 'fresh' },
    icon: GlobeIcon,
  },
  {
    id: 'salary',
    label: 'Salary leaders',
    detail: 'Highest pay',
    patch: { sort: 'salary' },
    icon: WalletCardsIcon,
  },
];
