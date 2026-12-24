import { useRef, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ToggleGroup, ToggleGroupItem, WorkspacePageHeader } from '@linearbits/sdk/ui';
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
              tabIndex={0}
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
  /** Tooltip. */
  title?: string;
  disabled?: boolean;
}

/**
 * The two switches inside a Jobs page. With `idPrefix` it shows one of several
 * panels (`role=tablist`, `aria-controls` → panels `${idPrefix}-panel-${id}`).
 * Without one it is a small choice (a filter, a layout, a unit) on the shared
 * ToggleGroup, a radio group. Arrow keys move and select in both.
 */
export function JobsSegmented<T extends string>({
  label,
  value,
  options,
  onChange,
  idPrefix,
  size = 'md',
  fill = false,
  iconOnly = false,
  disabled = false,
  className,
  id,
}: {
  label: string;
  /** null while nothing is chosen yet. */
  value: T | null;
  options: readonly JobsSegment<T>[];
  onChange: (id: T) => void;
  idPrefix?: string;
  size?: 'sm' | 'md';
  /** Take the full width, one equal part per option. */
  fill?: boolean;
  /** Icons alone; the label stays as the name and tooltip. */
  iconOnly?: boolean;
  disabled?: boolean;
  className?: string | undefined;
  id?: string | undefined;
}) {
  // On phones the switch scrolls sideways: fade a hiding edge, keep the chosen view in view.
  const rowRef = useRef<HTMLDivElement>(null);
  useScrollRow(rowRef, { selector: '[aria-selected="true"], [aria-checked="true"]', key: value });
  const rowClass = cn(
    'jobs-seg',
    size === 'sm' && 'jobs-seg--sm',
    fill && 'jobs-seg--fill',
    className,
  );
  const content = ({ icon: Icon, label: text, badge }: JobsSegment<T>) => (
    <>
      {Icon ? <Icon className="jobs-seg__icon" aria-hidden /> : null}
      {iconOnly ? null : <span className="jobs-seg__label">{text}</span>}
      {badge != null && badge !== false ? <span className="jobs-seg__badge">{badge}</span> : null}
    </>
  );
  const shared = (option: JobsSegment<T>) => ({
    'aria-label': iconOnly ? option.label : undefined,
    title: option.title ?? (iconOnly ? option.label : undefined),
    'data-hue': option.hue,
    className: 'jobs-seg__btn',
  });
  if (!idPrefix) {
    return (
      <ToggleGroup
        ref={rowRef}
        type="single"
        size="sm"
        id={id}
        aria-label={label}
        value={value}
        onValueChange={(next) => onChange(next as T)}
        disabled={disabled}
        className={rowClass}
      >
        {options.map((option) => (
          <ToggleGroupItem
            key={option.id}
            value={option.id}
            disabled={option.disabled}
            {...shared(option)}
          >
            {content(option)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    );
  }
  return (
    <div
      ref={rowRef}
      id={id}
      role="tablist"
      aria-label={label}
      className={rowClass}
      onKeyDown={(event) => rovingKeyDown(event, '[role="tab"]', { orientation: 'horizontal' })}
    >
      {options.map((option, index) => {
        const selected = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${option.id}`}
            aria-controls={`${idPrefix}-panel-${option.id}`}
            aria-selected={selected}
            tabIndex={selected || (value === null && index === 0) ? 0 : -1}
            disabled={disabled || option.disabled}
            onClick={() => onChange(option.id)}
            {...shared(option)}
          >
            {content(option)}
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
  return (
    <WorkspacePageHeader
      variant="inline"
      data-hue={hue}
      {...(tourSection ? { 'data-tour': JOBS_SECTION_TOUR_ANCHOR } : {})}
      headingLevel={headingLevel}
      title={title}
      meta={status}
      subtitle={subtitle}
      actions={actions}
      innerClassName={cn('jobs-cmd', className)}
      identityClassName="jobs-cmd__lead"
      actionsClassName="jobs-cmd__actions"
    >
      {stats}
      {views}
      {children}
    </WorkspacePageHeader>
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
