import { useState, type ReactNode } from 'react';
import { ChevronRightIcon, type LucideIcon } from 'lucide-react';

/**
 * One folding group of the profile: the summary names it and counts what is
 * filled, so a finished profile reads as a short list. Sections with a missing
 * core detail start open.
 */
export function ProfileSection({
  icon: Icon,
  title,
  filled,
  total,
  needed = 0,
  defaultOpen,
  hint,
  actions,
  children,
}: {
  icon: LucideIcon;
  title: string;
  filled: number;
  total: number;
  /** Core autofill details still missing here. */
  needed?: number;
  defaultOpen: boolean;
  hint?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const [initialOpen] = useState(defaultOpen);
  return (
    <details open={initialOpen} className="group border-t border-[var(--jobs-hairline)]">
      <summary className="-mx-2 flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-md px-2 py-2 transition-colors duration-150 hover:bg-[var(--jobs-muted-fill)] [&::-webkit-details-marker]:hidden">
        <Icon className="size-3.5 shrink-0 text-ink3" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-[length:var(--fs-xs)] font-semibold text-ink">
          {title}
        </span>
        {needed > 0 ? (
          <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-warn">
            <span aria-hidden className="jobs-dot jobs-dot--warn" />
            {needed} needed
          </span>
        ) : null}
        <span className="shrink-0 text-[12px] tabular-nums text-ink3">
          {filled}/{total}
        </span>
        <ChevronRightIcon
          className="size-3.5 shrink-0 text-ink3 transition-transform group-open:rotate-90"
          aria-hidden
        />
      </summary>
      <div className="flex flex-col gap-3 pb-4 pt-1">
        {hint || actions ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            {hint ? <p className="text-[12px] leading-relaxed text-ink3">{hint}</p> : <span />}
            {actions}
          </div>
        ) : null}
        {children}
      </div>
    </details>
  );
}
