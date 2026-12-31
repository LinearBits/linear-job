import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRightIcon, type LucideIcon } from 'lucide-react';
import { chromeText, cn, focusRing } from '@linearbits/sdk/ui';

export type HubLayout = 'cards' | 'list';

/**
 * One settings area on the Hub: a bordered card in the grid, or a compact row
 * in the list with its live current-value summary aligned on the right.
 */
export function HubCard({
  layout,
  to,
  icon: Icon,
  title,
  description,
  summary,
  badge,
}: {
  readonly layout: HubLayout;
  readonly to: string;
  readonly icon: LucideIcon;
  readonly title: string;
  readonly description: string;
  readonly summary?: ReactNode | undefined;
  readonly badge?: string | undefined;
}) {
  const chevron = (
    <ChevronRightIcon
      aria-hidden="true"
      className="size-4 shrink-0 text-ink3 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5"
    />
  );

  if (layout === 'list') {
    return (
      <li>
        <Link
          to={to}
          className={cn(
            focusRing,
            'group flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-2.5 transition-colors hover:bg-[var(--jh-soft)] motion-reduce:transition-none md:flex-nowrap',
          )}
        >
          <span
            aria-hidden="true"
            className="grid size-7 shrink-0 place-items-center rounded-[var(--radius)] bg-[var(--jh-soft)] text-[var(--jh-ink)]"
          >
            <Icon className="size-3.5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span
                className={cn(
                  chromeText.sm,
                  'block [overflow-wrap:anywhere] font-semibold text-ink',
                )}
              >
                {title}
              </span>
              {badge ? (
                <span className="rounded-full bg-panel2 px-1.5 py-0.5 text-[12px] font-medium text-ink3">
                  {badge}
                </span>
              ) : null}
            </span>
            <span className={cn(chromeText.xs, 'block truncate text-ink3')}>{description}</span>
          </span>
          {summary !== undefined ? (
            <span
              className={cn(
                chromeText.xs,
                'order-last block min-w-0 basis-full ps-10 font-medium text-[var(--jh-ink)] md:order-none md:w-[clamp(10rem,36%,24rem)] md:shrink-0 md:basis-auto md:ps-0 md:text-end',
              )}
            >
              {summary}
            </span>
          ) : null}
          {chevron}
        </Link>
      </li>
    );
  }

  return (
    <li>
      <Link
        to={to}
        className={cn(
          focusRing,
          'jobs-card jobs-card--interactive group flex h-full min-w-0 flex-col gap-3 p-4 motion-reduce:transition-none',
        )}
      >
        <span className="flex w-full items-start justify-between gap-2">
          <span
            aria-hidden="true"
            className="grid size-9 shrink-0 place-items-center rounded-[var(--jobs-radius-icon,var(--radius))] border border-border-muted bg-surface-75 text-foreground-light shadow-[var(--surface-rim,none)] transition-[border-color,color,background-color] duration-150 group-hover:border-[var(--jh-line)] group-hover:bg-[var(--jh-soft)] group-hover:text-[var(--jh-ink)]"
          >
            <Icon className="size-4" strokeWidth={1.6} />
          </span>
          {badge ? (
            <span className="rounded-full border border-border-muted bg-surface-75/80 px-2 py-0.5 font-mono text-[12px] leading-4 font-medium text-ink3 tabular-nums">
              {badge}
            </span>
          ) : null}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-center justify-between gap-2">
            <span
              className={cn(
                chromeText.sm,
                'min-w-0 [overflow-wrap:anywhere] font-semibold tracking-[-0.01em] text-ink',
              )}
            >
              {title}
            </span>
            {chevron}
          </span>
          <span className={cn(chromeText.xs, 'line-clamp-2 leading-[1.45] text-ink3')}>
            {description}
          </span>
          {summary !== undefined ? (
            <span className={cn(chromeText.xs, 'mt-auto pt-1.5 font-medium text-[var(--jh-ink)]')}>
              {summary}
            </span>
          ) : null}
        </span>
      </Link>
    </li>
  );
}
