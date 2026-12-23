import { useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { cn } from '@/lib/utils/cn';
import { salaryLabel } from '@jobs/lib/format';
import { CompanyAvatar, sourceLabel } from '@jobs/shell/hub/shared/hubUi';
import {
  formatJobLocation,
  jobWorkMode,
  WORK_MODE_LABELS,
} from '@jobs/shell/jobs/data/jobLocation';
import type { Application } from '@jobs/lib/types/jobTypes';

export function AIApplySavedJobsList({
  apps,
  selected,
  selectedCount,
  onToggle,
}: {
  apps: Application[];
  selected: Set<string>;
  selectedCount: number;
  onToggle: (id: string, checked: boolean) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtual = apps.length > 150;
  const virtualizer = useVirtualizer({
    count: virtual ? apps.length : 0,
    getScrollElement: () => scrollRef.current,
    getItemKey: (index) => apps[index]?.id ?? index,
    estimateSize: () => 48,
    gap: 2,
    overscan: 6,
  });
  const rows = virtual
    ? virtualizer.getVirtualItems()
    : apps.map((_, index) => ({ index, start: 0 }));
  return (
    <div
      ref={scrollRef}
      role="region"
      aria-label="Saved jobs"
      tabIndex={0}
      className="max-h-72 overflow-y-auto overscroll-contain"
    >
      <ul
        className={virtual ? 'relative' : 'flex flex-col gap-px'}
        style={virtual ? { height: virtualizer.getTotalSize() } : undefined}
      >
        {rows.map((row) => {
          const app = apps[row.index];
          if (!app) return null;
          const title = app.jobTitle || app.job?.title || 'Untitled role';
          const company = app.jobCompany || app.job?.companyName || '';
          const job = app.job ?? null;
          const salary = job ? salaryLabel(job) : '';
          const location = job ? formatJobLocation(job.location).label : app.capturedLocation || '';
          const mode = job ? jobWorkMode(job) : null;
          const workMode = mode ? WORK_MODE_LABELS[mode] : '';
          const matchScore = typeof job?.matchScore === 'number' ? job.matchScore : null;
          return (
            <li
              key={app.id}
              data-index={virtual ? row.index : undefined}
              ref={virtual ? virtualizer.measureElement : undefined}
              style={
                virtual
                  ? {
                      position: 'absolute',
                      left: 0,
                      top: 0,
                      width: '100%',
                      transform: `translateY(${row.start}px)`,
                    }
                  : undefined
              }
              className={cn(
                'rounded-md transition-colors duration-150',
                selected.has(app.id)
                  ? 'bg-[var(--jobs-muted-fill)]'
                  : 'hover:bg-[var(--jobs-muted-fill)]',
              )}
            >
              <label className="flex min-w-0 cursor-pointer items-center gap-2.5 px-2 py-1.5">
                <input
                  type="checkbox"
                  className="shrink-0"
                  aria-label={`Select ${title} at ${company || 'employer'}`}
                  checked={selected.has(app.id)}
                  disabled={selectedCount >= 25 && !selected.has(app.id)}
                  onChange={(event) => onToggle(app.id, event.target.checked)}
                />
                <CompanyAvatar
                  name={company || title}
                  logoUrl={job?.companyLogoUrl}
                  slug={job?.companySlug}
                  className="size-7 shrink-0 rounded-md"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-baseline gap-1.5">
                    <span className="truncate text-[length:var(--fs-xs)] font-medium text-ink">
                      {title}
                    </span>
                    {company ? (
                      <span className="shrink-0 truncate text-[12px] text-ink3">{company}</span>
                    ) : null}
                  </span>
                  <span className="block truncate text-[12px] text-ink3">
                    {[
                      app.kitReady
                        ? 'Kit ready'
                        : app.resumeId || app.resumeVariantId
                          ? app.coverLetterId
                            ? 'Résumé + letter'
                            : 'Résumé linked'
                          : 'No résumé yet',
                      salary,
                      location,
                      workMode,
                      app.atsProvider ? sourceLabel(app.atsProvider) : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                {matchScore !== null ? (
                  <span
                    className="shrink-0 text-[12px] tabular-nums text-ink3"
                    title={`${matchScore}% skill match`}
                  >
                    {matchScore}%
                  </span>
                ) : null}
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
