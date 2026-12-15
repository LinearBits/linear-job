// Shared presentational bits for the intel popover cards.

import { Link } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import type { IntelCompRange, IntelSampleJob } from './intelApi';
import { searchJobPath } from '@jobs/jobsPaths';

export const intelCtaClass =
  'inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-[length:var(--fs-xs)] font-medium text-ink2 underline decoration-[color-mix(in_oklab,var(--text-3)_50%,transparent)] underline-offset-2 transition-colors hover:text-ink hover:decoration-current';

export function IntelSectionLabel({ icon: Icon, title }: { icon: LucideIcon; title: string }) {
  return (
    <p className="flex items-center gap-1.5 text-[length:var(--fs-2xs)] font-medium text-ink3">
      <Icon className="h-3 w-3 shrink-0" aria-hidden />
      {title}
    </p>
  );
}

export function IntelSkeleton() {
  return (
    <div className="space-y-1.5" aria-hidden data-testid="intel-skeleton">
      <div className="grid grid-cols-2 gap-1.5">
        <div className="h-9 animate-pulse rounded-lg bg-panel2" />
        <div className="h-9 animate-pulse rounded-lg bg-panel2" />
        <div className="h-9 animate-pulse rounded-lg bg-panel2" />
        <div className="h-9 animate-pulse rounded-lg bg-panel2" />
      </div>
      <div className="h-2.5 w-3/5 animate-pulse rounded bg-panel2" />
      <div className="h-2.5 w-2/3 animate-pulse rounded bg-panel2" />
    </div>
  );
}

/** One cell of the popovers' stat grid: a label over its value, no box. */
export function IntelStatTile({
  icon: Icon,
  label,
  value,
}: {
  icon: LucideIcon;
  label: string;
  value: string | number;
}) {
  return (
    <div className="min-w-0 py-0.5">
      <p className="flex items-center gap-1 text-[length:var(--fs-2xs)] text-ink3">
        <Icon className="h-3 w-3 shrink-0" aria-hidden />
        {label}
      </p>
      <p className="mt-0.5 truncate text-[length:var(--fs-xs)] font-semibold tabular-nums text-ink">
        {value}
      </p>
    </div>
  );
}

/** "$120K – $160K USD" from an intel comp range; null when below the disclosure gate. */
export function formatCompRange(comp: IntelCompRange | null): string | null {
  if (!comp || comp.p25 == null || comp.p75 == null) return null;
  const fmt = (n: number) => {
    try {
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: comp.currency || 'USD',
        maximumFractionDigits: 0,
        notation: 'compact',
      }).format(n);
    } catch {
      return n.toLocaleString();
    }
  };
  return `${fmt(comp.p25)} – ${fmt(comp.p75)}`;
}

export function IntelSampleJobRow({ job }: { job: IntelSampleJob }) {
  return (
    <Link
      to={searchJobPath(job.id)}
      className="block rounded-md px-2 py-1 transition-colors hover:bg-[var(--jobs-muted-fill)]"
    >
      <span className="block truncate text-[length:var(--fs-2xs)] font-medium text-ink">
        {job.title}
      </span>
      <span className="block truncate text-[10px] text-ink3">
        {job.companyName}
        {job.remote ? ' · Remote' : job.location ? ` · ${job.location}` : ''}
      </span>
    </Link>
  );
}
