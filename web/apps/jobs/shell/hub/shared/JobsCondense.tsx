/**
 * Condensing primitives for Jobs pages: secondary actions go behind one "More"
 * pill (or a "⋯" icon on cards), and a long run of stat pills folds its tail
 * into a "+N" popover, so a command row stays one line.
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { MoreHorizontalIcon, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { guardUnsavedLinkClick } from '@jobs/hooks/useUnsavedEdits';
import { JobsStatPills, type JobsStat } from '@jobs/design/components/JobsCommandRow';
import type { JobsHue } from '@jobs/design/jobsHue';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import './jobSearch.css';

const ITEM =
  'group flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[length:var(--fs-xs)] font-medium text-ink2 transition-colors hover:bg-[var(--jh-soft)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-50';

/**
 * One action in a page's "More" popover: a link, a download, or a button, with
 * a hued icon tile and an optional hint line. Carries `data-option` so the
 * popover's arrow keys walk it.
 */
export function MenuItem({
  icon: Icon,
  label,
  hint,
  hue,
  close,
  disabled,
  opensDialog = false,
  current = false,
  to,
  href,
  download,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  hint?: string | undefined;
  hue?: JobsHue | undefined;
  /** The popover's close callback; called after the item runs. */
  close?: (() => void) | undefined;
  disabled?: boolean;
  /**
   * The action opens a dialog: run it after the popover has closed and handed
   * focus back to its pill, so the dialog's focus trap keeps focus.
   */
  opensDialog?: boolean;
  /** The link is the page already open: marked `aria-current` and lit. */
  current?: boolean;
  /** In-app route (a `Link`). */
  to?: string;
  /** A plain URL; with `download`, a file. */
  href?: string;
  download?: string;
  onClick?: () => void;
}) {
  const body = (
    <>
      <span
        aria-hidden
        data-hue={hue}
        className="grid size-6 shrink-0 place-items-center text-ink3"
      >
        <Icon className="size-3.5" />
      </span>
      <span className="flex min-w-0 flex-col" title={hint ? `${label} — ${hint}` : label}>
        <span className="truncate font-medium text-ink">{label}</span>
        {hint ? (
          <span className="truncate text-[length:var(--fs-2xs)] font-normal text-ink3">{hint}</span>
        ) : null}
      </span>
    </>
  );
  if (to !== undefined) {
    return (
      <Link
        data-option
        to={to}
        aria-current={current ? 'page' : undefined}
        onClick={(event) => {
          guardUnsavedLinkClick(event);
          if (!event.defaultPrevented) close?.();
        }}
        className={cn(ITEM, current && 'bg-[var(--jobs-muted-fill)] text-ink')}
      >
        {body}
      </Link>
    );
  }
  if (href !== undefined) {
    return (
      <a data-option href={href} download={download} onClick={() => close?.()} className={ITEM}>
        {body}
      </a>
    );
  }
  return (
    <button
      tabIndex={disabled ? -1 : 0}
      type="button"
      data-option
      disabled={disabled}
      onClick={() => {
        if (opensDialog && close) {
          close();
          requestAnimationFrame(() => onClick?.());
          return;
        }
        onClick?.();
        close?.();
      }}
      className={ITEM}
    >
      {body}
    </button>
  );
}

/** A small sentence-case label over a group of menu items. */
export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <p className="px-2 pb-0.5 pt-1.5 text-[length:var(--fs-2xs)] font-medium text-ink3 first:pt-0.5">
      {children}
    </p>
  );
}

/**
 * The page's overflow popover: secondary actions (exports, imports, links to
 * other areas) behind one "More" pill so the command row stays one line.
 */
export function MoreMenu({
  label = 'More',
  hue = 'amber',
  width = 272,
  iconOnly = false,
  icon = MoreHorizontalIcon,
  className,
  children,
}: {
  label?: string;
  hue?: JobsHue;
  width?: number;
  /** A square "⋯" trigger (cards, tight rows); `label` stays its accessible name. */
  iconOnly?: boolean;
  icon?: LucideIcon;
  className?: string;
  children: (close: () => void) => ReactNode;
}) {
  const triggerClass = cn(iconOnly && 'jobs-more--icon', className);
  return (
    <FilterDropdown
      label={label}
      icon={icon}
      align="end"
      width={width}
      {...(triggerClass ? { className: triggerClass } : {})}
    >
      {(close) => (
        <div data-hue={hue} className="flex flex-col gap-px p-1.5">
          {children(close)}
        </div>
      )}
    </FilterDropdown>
  );
}

/**
 * Stat pills that show at most `max` and fold the rest into a "+N" popover.
 * A pill that wants attention (`alert`) is never folded away.
 */
export function FoldedStatPills({
  label,
  items,
  max,
  className,
}: {
  label: string;
  items: readonly JobsStat[];
  max: number;
  className?: string | undefined;
}) {
  const visible: JobsStat[] = [];
  const folded: JobsStat[] = [];
  let room = Math.max(0, max - items.filter((item) => item.alert).length);
  for (const item of items) {
    if (item.alert) {
      visible.push(item);
    } else if (room > 0) {
      visible.push(item);
      room -= 1;
    } else {
      folded.push(item);
    }
  }
  return (
    <JobsStatPills
      label={label}
      items={visible}
      {...(className ? { className } : {})}
      after={
        folded.length > 0 ? (
          <FilterDropdown
            label={`+${folded.length}`}
            ariaLabel={`${folded.length} more: ${label}`}
            align="start"
            width={240}
            className="jobs-stats__more"
          >
            {(close) => (
              <div className="p-2">
                <JobsStatPills
                  label={label}
                  className="jobs-stats--stack"
                  items={folded.map((item) =>
                    item.onClick
                      ? {
                          ...item,
                          onClick: () => {
                            item.onClick?.();
                            close();
                          },
                        }
                      : item,
                  )}
                />
              </div>
            )}
          </FilterDropdown>
        ) : null
      }
    />
  );
}
