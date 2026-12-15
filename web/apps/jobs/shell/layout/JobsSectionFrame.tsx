import { type ReactNode, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { TOUR_ANCHORS, tourAnchor } from '@/surfaces/learning/learn/tour';
import { SectionTabs, type SectionTab } from '@jobs/shell/pipeline/SectionTabs';
import { useJobsScrollFrame } from '@jobs/hooks/useJobsScrollFrame';
import { useJobsStudioOptional } from '@jobs/shell/studio/JobsStudioContext';
import { activeNavItem } from './jobsNavItems';

const FRAME_WIDTH = {
  narrow: 'max-w-5xl',
  default: 'max-w-7xl',
  wide: 'max-w-[96rem]',
  full: 'max-w-none',
} as const;

export type JobsFrameWidth = keyof typeof FRAME_WIDTH;

/**
 * The one compact header row a Jobs page gets, flush under the module nav: the
 * section's icon and title (from `lg` when there are sub-pages), the
 * sub-pages, and the page's actions on the right. The title is always the
 * page's `h1`.
 */
export function JobsSectionBar({
  title,
  icon,
  tabs,
  meta,
  actions,
  className,
}: {
  title: string;
  /** Defaults to the active nav item's icon. */
  icon?: LucideIcon;
  tabs?: readonly SectionTab[];
  /** Short status beside the title or tabs (a count, a sync state). */
  meta?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  const { pathname } = useLocation();
  const inStudio = useJobsStudioOptional() !== null;
  const Icon = icon ?? activeNavItem(pathname)?.icon;
  const hasTabs = !inStudio && Boolean(tabs && tabs.length > 0);
  // A folded bar is a 1px box: the tour's "page bar" step goes to the page's
  // own command row instead (JobsCommandRow carries the same anchor).
  const folds = inStudio && !meta && !actions;
  return (
    <div
      className={cn(
        'jobs-section-bar flex h-9 shrink-0 items-stretch gap-2 border-b border-edge px-3 sm:gap-3 sm:px-4',
        className,
      )}
      // In the Studio the header marks the page and its command row titles it,
      // so a bar holding nothing but its title folds away (studio.css); the h1 stays.
      data-studio={inStudio ? 'true' : undefined}
      {...(folds ? {} : tourAnchor(TOUR_ANCHORS.jobsSection))}
    >
      <div className={cn('flex min-w-0 shrink-0 items-center gap-2', hasTabs && 'max-lg:sr-only')}>
        {Icon ? (
          <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--jh,var(--accent))]" aria-hidden />
        ) : null}
        <h1 className="truncate text-[13px] font-semibold tracking-tight text-ink">{title}</h1>
      </div>
      {hasTabs ? (
        <>
          <span aria-hidden className="hidden h-4 w-px shrink-0 self-center bg-edge lg:block" />
          <div className="min-w-0 flex-1">
            <SectionTabs label={title} tabs={tabs ?? []} />
          </div>
        </>
      ) : (
        <div className="flex-1" />
      )}
      {meta ? (
        <div
          data-section-meta
          className="hidden shrink-0 items-center text-[length:var(--fs-2xs)] text-ink3 sm:flex"
        >
          {meta}
        </div>
      ) : null}
      {actions ? (
        <div data-section-actions className="flex shrink-0 items-center gap-1.5">
          {actions}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The scroll region every Jobs page body sits in. Learn's shell clips the
 * route, so a page that does not own its scrolling would be cut off.
 */
export function JobsScrollFrame({
  width = 'default',
  className,
  innerClassName,
  children,
}: {
  width?: JobsFrameWidth;
  className?: string;
  innerClassName?: string;
  children: ReactNode;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  useJobsScrollFrame(frameRef);
  return (
    <div
      ref={frameRef}
      className={cn(
        'jobs-scroll-frame min-h-0 flex-1 overflow-y-auto overscroll-contain',
        className,
      )}
    >
      <div
        className={cn(
          'mx-auto grid w-full grid-cols-[minmax(0,1fr)] content-start gap-[var(--jobs-gap,0.75rem)] px-3 pb-[var(--jobs-pad,0.75rem)] pt-[var(--jobs-pad,0.75rem)] sm:px-4',
          FRAME_WIDTH[width],
          innerClassName,
        )}
      >
        {children}
      </div>
    </div>
  );
}

/** A section bar over its scrolling body: the frame of every sectioned Jobs area. */
export function JobsSectionFrame({
  title,
  icon,
  tabs,
  meta,
  actions,
  width,
  children,
}: {
  title: string;
  icon?: LucideIcon;
  tabs?: readonly SectionTab[];
  meta?: ReactNode;
  actions?: ReactNode;
  width?: JobsFrameWidth;
  children: ReactNode;
}) {
  return (
    <>
      <JobsSectionBar
        title={title}
        {...(icon ? { icon } : {})}
        {...(tabs ? { tabs } : {})}
        {...(meta ? { meta } : {})}
        {...(actions ? { actions } : {})}
      />
      <JobsScrollFrame {...(width ? { width } : {})}>{children}</JobsScrollFrame>
    </>
  );
}
