import { useEffect, useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarRange, Info, type LucideIcon } from 'lucide-react';
import { Tooltip } from '@linearbits/design/components';
import { companyLogoUrl } from '@/components/shared/CompanyAvatar';
import { companyLogoSrc } from '@jobs/shell/hub/shared/hubUi';
import { cn } from '@/lib/utils/cn';
import {
  DropdownHeader,
  DropdownList,
  DropdownOption,
  FilterDropdown,
} from '@jobs/shell/hub/job-search/FilterDropdown';

/**
 * A focusable "how is this counted?" hint. The bubble is visual only, so the
 * same text is wired to the button as its description for screen readers.
 */
function InfoTip({ label, children }: { label: string; children: string }) {
  const descriptionId = useId();
  return (
    <Tooltip label={<span className="block max-w-[34ch] text-left">{children}</span>}>
      <button
        type="button"
        aria-label={label}
        aria-describedby={descriptionId}
        className="grid size-5 shrink-0 place-items-center rounded-full text-ink3 transition hover:bg-panel2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
      >
        <Info className="size-3.5" aria-hidden />
        <span id={descriptionId} className="sr-only">
          {children}
        </span>
      </button>
    </Tooltip>
  );
}

/** The quiet "See all →" link in a Market card's header. */
export function MarketCardLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="jobs-card__link">
      {children}
      <ArrowRight className="size-3.5" aria-hidden />
    </Link>
  );
}

/**
 * A titled Market panel: a flat hairline card with a plain header (title,
 * optional "how is this counted?" hint, one muted caption line) and at most one
 * trailing link.
 */
export function MarketCard({
  title,
  caption,
  definition,
  action,
  children,
  className,
  bodyClassName,
}: {
  title: string;
  caption?: ReactNode;
  /** Longer "how is this counted?" text, kept behind an info hint beside the title. */
  definition?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string | undefined;
  bodyClassName?: string;
}) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className={cn('jobs-card flex min-w-0 flex-col p-3 sm:p-4', className)}
    >
      <header className="flex min-w-0 items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1">
            <h2
              id={headingId}
              className="truncate text-sm font-semibold leading-5 tracking-[-0.01em] text-ink"
            >
              {title}
            </h2>
            {definition ? <InfoTip label={`About “${title}”`}>{definition}</InfoTip> : null}
          </div>
          {caption ? (
            <p className="mt-0.5 text-[length:var(--fs-xs,0.75rem)] leading-4 text-ink3">
              {caption}
            </p>
          ) : null}
        </div>
        {action ? <div className="shrink-0 pt-0.5">{action}</div> : null}
      </header>
      <div className={cn('mt-3 flex min-h-0 flex-1 flex-col', bodyClassName)}>{children}</div>
    </section>
  );
}

/** A card body with nothing to chart yet: one line and a hint, no illustration. */
export function CardEmpty({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="grid flex-1 place-content-center gap-1 px-2 py-6 text-center">
      <p className="text-[length:var(--fs-sm,0.8125rem)] font-medium text-ink2">{title}</p>
      {hint ? (
        <p className="mx-auto max-w-[38ch] text-[length:var(--fs-xs,0.75rem)] leading-snug text-ink3">
          {hint}
        </p>
      ) : null}
      {action ? <div className="mt-2 flex justify-center">{action}</div> : null}
    </div>
  );
}

/**
 * A middle-50% band on a hairline track with the median marked in the accent.
 * Positions are percentages of the shared scale; the numbers sit beside it in
 * text, so the meter itself is decoration.
 */
export function RangeMeter({ from, to, mark }: { from: number; to: number; mark: number }) {
  const clamp = (value: number) => Math.min(100, Math.max(0, value));
  const left = clamp(from);
  const right = Math.max(left, clamp(to));
  return (
    <div aria-hidden className="relative h-2.5">
      <span className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-ink3/15" />
      <span
        className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-ink3/50"
        style={{ left: `${left}%`, width: `${Math.max(1.5, right - left)}%` }}
      />
      <span
        className="absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent ring-2 ring-panel"
        style={{ left: `${clamp(mark)}%` }}
      />
    </div>
  );
}

/** The tab panel a Market view's body sits in while the hub's Trends ⇄ Salaries switch controls it. */
export interface MarketViewPanel {
  id: string;
  labelledBy: string;
}

export function marketViewPanelProps(panel: MarketViewPanel | undefined) {
  return panel
    ? { id: panel.id, role: 'tabpanel' as const, 'aria-labelledby': panel.labelledBy }
    : {};
}

/**
 * A window switch folded into one quiet pill that names the current pick
 * ("7 days ▾"). `children` adds sections under the options (Salaries' currency).
 */
export function WindowDropdown<T extends string>({
  label,
  heading = label,
  options,
  value,
  onChange,
  shown,
  icon = CalendarRange,
  width = 220,
  children,
}: {
  label: string;
  /** Names the options inside the panel when the pill holds more than them. */
  heading?: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  /** What the pill shows; the picked option's label by default. */
  shown?: string;
  icon?: LucideIcon;
  width?: number;
  children?: (close: () => void) => ReactNode;
}) {
  const display = shown ?? options.find((option) => option.value === value)?.label ?? value;
  return (
    <FilterDropdown
      label={label}
      value={display}
      ariaLabel={`${label}: ${display}`}
      icon={icon}
      variant="quiet"
      width={width}
    >
      {(close) => (
        <>
          <DropdownHeader title={heading} />
          <DropdownList ariaLabel={heading}>
            {options.map((option) => (
              <DropdownOption
                key={option.value}
                selected={option.value === value}
                label={option.label}
                onSelect={() => {
                  if (option.value !== value) onChange(option.value);
                  close();
                }}
              />
            ))}
          </DropdownList>
          {children?.(close)}
        </>
      )}
    </FilterDropdown>
  );
}

/**
 * A note that would repeat on every visit, kept to one line: a badge, the
 * headline, and the explanation behind a "Why" popover. `tone` colours only the
 * status dot.
 */
export function NoteLine({
  badge,
  title,
  details,
  tone = 'warn',
  actions,
}: {
  badge?: string;
  title: string;
  details?: ReactNode;
  tone?: 'warn' | 'neutral';
  actions?: ReactNode;
}) {
  return (
    <div
      role="note"
      className="flex min-w-0 items-center gap-2 rounded-lg border border-[var(--jobs-hairline)] bg-panel py-1 pl-2.5 pr-1 text-[length:var(--fs-xs,0.75rem)]"
    >
      <span
        className={cn(
          'jobs-dot shrink-0',
          tone === 'warn' ? 'jobs-dot--warn' : 'jobs-dot--neutral',
        )}
        aria-hidden
      />
      {badge ? <span className="jobs-tag">{badge}</span> : null}
      <span className="min-w-0 flex-1 truncate text-ink2">{title}</span>
      {details ? (
        <FilterDropdown
          label="Why"
          ariaLabel={`Why: ${title}`}
          icon={Info}
          variant="quiet"
          align="end"
          width={320}
        >
          {() => (
            <div className="p-3 text-[length:var(--fs-xs,0.75rem)] leading-relaxed text-ink2">
              {details}
            </div>
          )}
        </FilterDropdown>
      ) : null}
      {actions}
    </div>
  );
}

/**
 * Learn's bundled mark for a company, if it has one. The lookup table is a
 * plain object, so only a string counts: a company called "Constructor" must
 * not get `Object.prototype.constructor` as its logo URL.
 */
function bundledLogo(name: string, slug: string): string | undefined {
  const byName = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const key of [byName, slug.toLowerCase()]) {
    if (!key) continue;
    const url: unknown = companyLogoUrl(key);
    if (typeof url === 'string' && url) return url;
  }
  return undefined;
}

/**
 * The employer's logo: the catalog's own, else Learn's bundled mark for the
 * big interviewers, else a monogram. A broken remote logo falls back too.
 */
export function CompanyLogo({
  name,
  slug = '',
  logoUrl,
  size = 'md',
}: {
  name: string;
  slug?: string;
  logoUrl?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
}) {
  // Every source that failed to load; when the bundled mark fails too, the monogram shows.
  const [broken, setBroken] = useState<readonly string[]>([]);
  useEffect(() => {
    setBroken([]);
  }, [logoUrl]);
  const src = [companyLogoSrc(logoUrl), bundledLogo(name, slug)].find(
    (candidate): candidate is string =>
      typeof candidate === 'string' && !broken.includes(candidate),
  );
  const box =
    size === 'xs' ? 'size-6' : size === 'sm' ? 'size-8' : size === 'md' ? 'size-10' : 'size-11';
  if (src) {
    return (
      <img
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => setBroken((current) => [...current, src])}
        className={cn(
          box,
          'shrink-0 rounded-lg border border-[var(--jobs-hairline)] bg-white object-contain',
          size === 'xs' ? 'rounded-md p-0.5' : size === 'lg' ? 'p-1.5' : 'p-1',
        )}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        box,
        'grid shrink-0 place-items-center rounded-lg border border-[var(--jobs-hairline)] bg-[var(--jobs-muted-fill)] font-semibold text-ink2',
        size === 'xs'
          ? 'rounded-md text-[length:var(--fs-2xs,0.625rem)]'
          : size === 'lg'
            ? 'text-[15px]'
            : 'text-[length:var(--fs-sm,0.8125rem)]',
      )}
    >
      {name.trim().charAt(0).toUpperCase() || '?'}
    </span>
  );
}

export function formatCount(value: number): string {
  return value.toLocaleString('en-US');
}

export function formatShare(value: number): string {
  return `${Math.round(value * 100)}%`;
}
