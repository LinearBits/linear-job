import { type ReactNode, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { TOUR_ANCHORS, tourAnchor } from '@/surfaces/learning/learn/tour';
import { useJobsScrollFrame } from '@jobs/hooks/useJobsScrollFrame';
import { resolveJobsRoute } from '@jobs/shell/nav/jobsNav';
import { useJobsStudioOptional } from '@jobs/shell/studio/JobsStudioContext';

const FRAME_WIDTH = {
  narrow: 'max-w-5xl',
  default: 'max-w-7xl',
  wide: 'max-w-[96rem]',
  full: 'max-w-none',
} as const;

export type JobsFrameWidth = keyof typeof FRAME_WIDTH;

/**
 * A Jobs page's compact title row, flush under the header: the page's icon
 * and `h1`, a short status, and its actions. The header carries the page
 * tabs, so in the Studio a bar holding only its title folds away (studio.css)
 * while its `h1` stays for screen readers.
 */
export function JobsSectionBar({
  title,
  icon,
  meta,
  actions,
  className,
}: {
  title: string;
  /** Defaults to the open page's icon. */
  icon?: LucideIcon;
  /** Short status beside the title (a count, a sync state). */
  meta?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  const { pathname } = useLocation();
  const inStudio = useJobsStudioOptional() !== null;
  const Icon = icon ?? resolveJobsRoute(pathname).icon;
  // A folded bar is a 1px box: the tour's "page bar" step goes to the page's
  // own command row instead (JobsCommandRow carries the same anchor).
  const folds = inStudio && !meta && !actions;
  return (
    <div
      className={cn(
        'jobs-section-bar flex shrink-0 items-center gap-2 border-b border-border-default px-3',
        className,
      )}
      data-studio={inStudio ? 'true' : undefined}
      {...(folds ? {} : tourAnchor(TOUR_ANCHORS.jobsSection))}
    >
      <Icon
        className="size-[var(--studio-nav-icon,1rem)] shrink-0 text-[var(--jh,var(--accent))]"
        aria-hidden
      />
      <h1 className="min-w-0 flex-1 truncate text-[length:var(--studio-nav-font,0.8125rem)] font-semibold tracking-tight text-ink">
        {title}
      </h1>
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
        'jobs-scroll-frame min-h-0 flex-1 overflow-y-auto overscroll-contain bg-studio',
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

/** A title bar over its scrolling body: the frame of every sectioned Jobs area. */
export function JobsSectionFrame({
  width,
  children,
  ...bar
}: {
  title: string;
  icon?: LucideIcon;
  meta?: ReactNode;
  actions?: ReactNode;
  width?: JobsFrameWidth;
  children: ReactNode;
}) {
  return (
    <>
      <JobsSectionBar {...bar} />
      <JobsScrollFrame {...(width ? { width } : {})}>{children}</JobsScrollFrame>
    </>
  );
}
