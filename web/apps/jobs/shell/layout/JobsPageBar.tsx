import type { ReactNode } from 'react';
import { ArrowLeftIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';

/**
 * A page's own toolbar under the Jobs navigation: an optional back step, the
 * page title, and the page's actions. Global chrome (account, product
 * switching) belongs to Learn's header, never here.
 */
export function JobsPageBar({
  title,
  eyebrow,
  onBack,
  backLabel = 'Back',
  actions,
  className,
}: {
  title?: ReactNode;
  eyebrow?: ReactNode;
  onBack?: () => void;
  backLabel?: string;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'jobs-section-bar flex min-h-11 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border-default bg-surface-100 px-3 py-1 sm:px-4',
        className,
      )}
    >
      {onBack ? (
        <button
          tabIndex={0}
          type="button"
          onClick={onBack}
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-ink3 transition hover:bg-panel2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 sm:min-h-9 sm:min-w-9"
          aria-label={backLabel}
          title={backLabel}
        >
          <ArrowLeftIcon className="h-3.5 w-3.5" aria-hidden />
          <span className="hidden sm:inline">{backLabel}</span>
        </button>
      ) : null}
      <div className="flex min-w-0 flex-[1_1_9rem] items-baseline gap-2">
        {eyebrow ? (
          <span className="heading-meta hidden truncate text-foreground-lighter sm:inline">
            {eyebrow}
          </span>
        ) : null}
        {eyebrow && title ? (
          <span
            aria-hidden
            className="hidden h-3 w-px shrink-0 self-center bg-border-default sm:inline-block"
          />
        ) : null}
        {title ? (
          <p className="heading-default min-w-0 break-words text-foreground">{title}</p>
        ) : null}
      </div>
      {actions ? (
        <div className="ms-auto flex max-w-full flex-wrap items-center justify-end gap-2">
          {actions}
        </div>
      ) : null}
    </div>
  );
}
