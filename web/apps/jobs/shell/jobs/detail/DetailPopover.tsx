import type { ReactNode } from 'react';
import { InfoIcon, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';

/**
 * A quiet ⓘ beside a rail heading that opens the rarely needed detail (dates,
 * percentiles, how a score is counted) in a popover instead of the page flow.
 */
export function DetailPopover({
  label,
  icon = InfoIcon,
  width = 296,
  className,
  children,
}: {
  /** The trigger's accessible name and the popover's label ("Posting details"). */
  label: string;
  icon?: LucideIcon;
  width?: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <FilterDropdown
      label={label}
      icon={icon}
      align="end"
      width={width}
      className={cn('jobs-more--icon -my-1', className)}
    >
      {() => <div className="grid gap-3 p-3 text-[length:var(--fs-xs)] text-ink2">{children}</div>}
    </FilterDropdown>
  );
}

/** A small label + value pair inside a detail popover or rail section. */
export function DetailFact({
  icon: Icon,
  label,
  value,
}: {
  icon?: LucideIcon;
  label: string;
  value: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1 text-[length:var(--fs-xs)] text-ink3">
        {Icon ? <Icon className="size-3 shrink-0" aria-hidden /> : null}
        {label}
      </dt>
      <dd className="mt-0.5 truncate text-[length:var(--fs-sm)] font-medium leading-snug text-ink">
        {value}
      </dd>
    </div>
  );
}
