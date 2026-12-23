import type { ReactNode } from 'react';
import { XCircleIcon, type LucideIcon } from 'lucide-react';
import { Notice } from '@linearbits/design/components';
import { cn } from '@/lib/utils/cn';

const FIELD_BASE =
  'w-full rounded-lg border border-border-control bg-field text-[length:var(--fs-xs)] text-foreground placeholder:text-foreground-lighter transition focus:border-border-control-hover focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:border-bad';

/** Space-separated element ids for `aria-describedby`, skipping the ones not shown. */
export function idList(...ids: (string | false | null | undefined)[]): string | undefined {
  const list = ids.filter(Boolean).join(' ');
  return list || undefined;
}

/** Text inputs and selects across the Auto-apply forms. */
export const APPLY_INPUT = cn(FIELD_BASE, 'h-9 px-3');

export const APPLY_TEXTAREA = cn(FIELD_BASE, 'px-3 py-2 leading-relaxed');

/** The one filled action in a card or view: flat accent. */
export const APPLY_BTN_PRIMARY =
  'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] bg-primary-solid px-3.5 text-[length:var(--fs-xs)] font-semibold text-primary-solid-foreground transition-colors duration-150 hover:bg-primary-solid-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] disabled:opacity-50';

export const APPLY_BTN_SECONDARY =
  'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border-control bg-control px-3 text-[length:var(--fs-xs)] font-medium text-foreground-light transition-colors duration-150 hover:border-border-control-hover hover:bg-surface-75 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] disabled:opacity-50';

/** A small bordered action for in-card helpers (STAR helper, guided sections). */
export const APPLY_BTN_SOFT =
  'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-border-control bg-control px-2.5 text-[length:var(--fs-2xs)] font-medium text-foreground-light transition-colors duration-150 hover:border-border-control-hover hover:bg-surface-75 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] disabled:opacity-50';

export const APPLY_ICON_BTN =
  'grid size-7 shrink-0 place-items-center max-sm:size-10 rounded-md text-ink3 transition-colors duration-150 hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';

/** A neutral tag: muted fill, no border, 20px tall. */
export const APPLY_CHIP =
  'inline-flex h-5 max-w-full items-center gap-1 rounded-md bg-[var(--jobs-muted-fill)] px-1.5 text-[11px] font-medium text-ink2';

/** A sentence-case eyebrow over a group (12px, muted). */
export const APPLY_EYEBROW = 'text-[12px] font-medium text-ink3';

export const APPLY_LABEL = 'text-[length:var(--fs-2xs)] font-medium text-ink2';

/** A labelled field: the label wraps the control so it names it. */
export function ApplyField({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={cn('flex min-w-0 flex-col gap-1', className)}>
      <span className={APPLY_LABEL}>{label}</span>
      {children}
    </label>
  );
}

/** A titled group of fields inside an Auto-apply card: a small icon, the title, a hint. */
export function ApplyFormSection({
  icon: Icon,
  title,
  hint,
  actions,
  className,
  children,
}: {
  icon: LucideIcon;
  title: string;
  hint?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-2.5', className)}>
      <div className="flex min-w-0 items-center gap-2">
        <Icon className="size-3.5 shrink-0 text-ink3" aria-hidden />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[length:var(--fs-xs)] font-semibold tracking-[-0.01em] text-ink">
            {title}
          </h3>
          {hint ? <p className="text-[length:var(--fs-2xs)] leading-4 text-ink3">{hint}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
      </div>
      {children}
    </div>
  );
}

/** The standard Auto-apply error notice, with an optional retry. */
export function ApplyErrorNotice({
  title,
  description,
  badge = 'Error',
  onRetry,
  actions,
}: {
  title: string;
  description: string;
  badge?: string;
  onRetry?: () => void;
  actions?: ReactNode;
}) {
  return (
    <Notice
      badge={badge}
      badgeTone="warning"
      title={title}
      description={description}
      media={<XCircleIcon className="mt-0.5 size-4 shrink-0 text-bad" aria-hidden />}
      actions={
        actions ??
        (onRetry ? (
          <button
            tabIndex={0}
            type="button"
            onClick={onRetry}
            className="rounded-sm text-[length:var(--fs-xs)] font-medium text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
          >
            Retry
          </button>
        ) : undefined)
      }
    />
  );
}
