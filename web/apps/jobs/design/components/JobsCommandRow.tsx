import { useRef, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { cn } from '@/lib/utils/cn';
import { rovingKeyDown } from '@/lib/utils/rovingFocus';
import { useScrollRow } from '@jobs/lib/dom/useScrollRow';
import type { JobsHue } from '../jobsHue';

/** Matches JOBS_TOUR_ANCHORS.jobsSection without importing shell/learn/tour into jobs/design. */
const JOBS_SECTION_TOUR_ANCHOR = 'jobs.section';

export interface JobsStat {
  id: string;
  label: string;
  value: ReactNode;
  hue?: JobsHue;
  icon?: LucideIcon;
  /** Tooltip / longer description. */
  title?: string;
  to?: string;
  onClick?: () => void;
  /**
   * Set only on a pill that toggles a filter: it becomes `aria-pressed`. A pill
   * that just navigates (an `onClick` with no `active`) stays a plain button.
   */
  active?: boolean;
  /** Draws attention (pulsing dot) — e.g. something waits on the user. */
  alert?: boolean;
}

/**
 * Colourful inline stat pills: the one-row replacement for a KPI card strip.
 * Each pill carries its own hue; a clickable pill toggles a filter.
 */
export function JobsStatPills({
  label,
  items,
  className,
  after,
}: {
  label: string;
  items: readonly JobsStat[];
  className?: string | undefined;
  /** Trailing content inside the group (FoldedStatPills' "+N" popover). */
  after?: ReactNode;
}) {
  // On phones the row scrolls sideways: fade a hiding edge, keep the lit filter in view.
  const rowRef = useRef<HTMLDivElement>(null);
  useScrollRow(rowRef, {
    selector: '[aria-pressed="true"]',
    key: items.find((item) => item.active)?.id,
  });
  return (
    <div ref={rowRef} role="group" aria-label={label} className={cn('jobs-stats', className)}>
      {items.map((item) => {
        const Icon = item.icon;
        const inner = (
          <>
            {Icon ? (
              <Icon className="jobs-stat__icon" aria-hidden strokeWidth={2.2} />
            ) : (
              <span aria-hidden className="jobs-stat__dot" />
            )}
            <span className="jobs-stat__value">{item.value}</span>
            <span className="jobs-stat__label">{item.label}</span>
          </>
        );
        const shared = {
          'data-hue': item.hue,
          'data-alert': item.alert || undefined,
          title: item.title,
          className: cn('jobs-stat', (item.to || item.onClick) && 'jobs-stat--action'),
        };
        if (item.to) {
          return (
            <Link key={item.id} to={item.to} {...shared}>
              {inner}
            </Link>
          );
        }
        if (item.onClick) {
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={item.active}
              onClick={item.onClick}
              {...shared}
            >
              {inner}
            </button>
          );
        }
        return (
          <span key={item.id} {...shared}>
            {inner}
          </span>
        );
      })}
      {after}
    </div>
  );
}

export interface JobsSegment<T extends string> {
  id: T;
  label: string;
  icon?: LucideIcon;
  badge?: ReactNode;
  hue?: JobsHue;
}

/**
 * A segmented switch; arrow keys move and select. With `idPrefix` it is a view
 * switch (`role=tablist`, `aria-controls` → panels `${idPrefix}-panel-${id}`);
 * without one it controls no panel (a filter, a layout mode) and is a radio group.
 */
export function JobsSegmented<T extends string>({
  label,
  value,
  options,
  onChange,
  idPrefix,
  size = 'md',
  className,
}: {
  label: string;
  value: T;
  options: readonly JobsSegment<T>[];
  onChange: (id: T) => void;
  idPrefix?: string;
  size?: 'sm' | 'md';
  className?: string | undefined;
}) {
  const tabs = Boolean(idPrefix);
  const itemRole = tabs ? 'tab' : 'radio';
  // On phones the switch scrolls sideways: fade a hiding edge, keep the chosen view in view.
  const rowRef = useRef<HTMLDivElement>(null);
  useScrollRow(rowRef, { selector: '[aria-selected="true"], [aria-checked="true"]', key: value });
  return (
    <div
      ref={rowRef}
      role={tabs ? 'tablist' : 'radiogroup'}
      aria-label={label}
      data-size={size}
      className={cn('jobs-seg', className)}
      onKeyDown={(event) =>
        rovingKeyDown(event, `[role="${itemRole}"]`, { orientation: 'horizontal' })
      }
    >
      {options.map((option) => {
        const Icon = option.icon;
        const selected = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            role={itemRole}
            id={idPrefix ? `${idPrefix}-tab-${option.id}` : undefined}
            aria-controls={idPrefix ? `${idPrefix}-panel-${option.id}` : undefined}
            {...(tabs ? { 'aria-selected': selected } : { 'aria-checked': selected })}
            tabIndex={selected ? 0 : -1}
            data-hue={option.hue}
            className="jobs-seg__btn"
            onClick={() => onChange(option.id)}
          >
            {Icon ? <Icon className="jobs-seg__icon" aria-hidden /> : null}
            <span>{option.label}</span>
            {option.badge != null && option.badge !== false ? (
              <span className="jobs-seg__badge">{option.badge}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The one compact row a Jobs page opens with: the title, an optional live
 * status, stat pills, a view switch, and the page's actions, on a flat strip
 * with a hairline under it. No hero card, no illustration: the header nav
 * already carries the page's icon and colour.
 */
export function JobsCommandRow({
  title,
  hue,
  headingLevel = 2,
  status,
  subtitle,
  stats,
  views,
  actions,
  className,
  tourSection = true,
  children,
}: {
  title: ReactNode;
  hue?: JobsHue;
  headingLevel?: 1 | 2;
  /** Tiny live/status marker beside the title. */
  status?: ReactNode;
  /** One short line under the title (wraps to two lines on phones). Prefer a tooltip or popover for anything longer. */
  subtitle?: ReactNode;
  stats?: ReactNode;
  views?: ReactNode;
  actions?: ReactNode;
  className?: string | undefined;
  /**
   * Anchor the page tour's "every page has its own bar" step here (the Studio
   * folds a section bar that holds only a title). Off where another step
   * already frames this row.
   */
  tourSection?: boolean;
  /** Extra inline content after the views (search box, filters). */
  children?: ReactNode;
}) {
  const Heading = headingLevel === 1 ? 'h1' : 'h2';
  return (
    <header
      data-hue={hue}
      className={cn('jobs-cmd', className)}
      {...(tourSection ? { 'data-tour': JOBS_SECTION_TOUR_ANCHOR } : {})}
    >
      <div className="jobs-cmd__lead">
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <Heading className="jobs-cmd__title heading-title">{title}</Heading>
            {status}
          </div>
          {subtitle ? <p className="jobs-cmd__subtitle">{subtitle}</p> : null}
        </div>
      </div>
      {stats}
      {views}
      {children}
      {actions ? <div className="jobs-cmd__actions">{actions}</div> : null}
    </header>
  );
}

/** A small "live" marker: a pulsing dot plus a word. */
export function JobsLiveDot({
  label = 'Live',
  tone = 'good',
}: {
  label?: string;
  tone?: 'good' | 'warn' | 'idle';
}) {
  return (
    <span className="jobs-live" data-tone={tone}>
      <span aria-hidden className="jobs-live__dot" />
      {label}
    </span>
  );
}
