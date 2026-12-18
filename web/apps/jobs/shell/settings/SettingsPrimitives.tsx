import { useId, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, type LucideIcon } from 'lucide-react';
import { Admonition, chromeText, cn, focusRing } from '@linearbits/sdk/ui';
import { useScrollToHashCard } from '@jobs/shell/apply/ApplyCard';
import { useJobsSettingsEnvironment } from './settingsContext';
import { useSettingFocus } from './useSettingFocus';

export {
  FactRow,
  GuestAccountNotice,
  NoMatches,
  ReadOnlyNote,
  SettingsSaveBar,
  SettingsToolbar,
  StatTile,
  StatTileSkeleton,
} from './SettingsWidgets';

export interface SectionJumpLink {
  readonly id: string;
  readonly label: string;
}

export interface RelatedSettingsLink {
  readonly to: string;
  readonly label: string;
  readonly description: string;
  readonly icon: LucideIcon;
}

/** Hued icon tile used across settings page headers, cards, and link rows. */
export function SettingsHueIcon({
  icon: Icon,
  size = 'md',
  className,
}: {
  readonly icon: LucideIcon;
  readonly size?: 'sm' | 'md' | 'lg';
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'grid shrink-0 place-items-center rounded-[var(--radius)] bg-[var(--jh-soft)] text-[var(--jh-ink)] ring-1 ring-inset ring-[var(--jh-line)]/40',
        size === 'sm' ? 'size-7' : size === 'lg' ? 'size-9' : 'size-8',
        className,
      )}
    >
      <Icon className={size === 'sm' ? 'size-3.5' : 'size-4'} />
    </span>
  );
}

/**
 * Standard header and scrolling body for every `/jobs/settings/*` page.
 * Handles `?find=` focus, `#hash` scrolling, and read-only impersonation notice.
 */
export function JobsSettingsPageShell({
  icon,
  eyebrow = 'Settings',
  title,
  description,
  actions,
  sections,
  relatedLinks,
  wide = false,
  children,
}: {
  readonly icon: LucideIcon;
  readonly eyebrow?: string | undefined;
  readonly title: string;
  readonly description?: string | undefined;
  readonly actions?: ReactNode | undefined;
  readonly sections?: readonly SectionJumpLink[] | undefined;
  readonly relatedLinks?: readonly RelatedSettingsLink[] | undefined;
  readonly wide?: boolean | undefined;
  readonly children: ReactNode;
}) {
  const { readOnly, configuration } = useJobsSettingsEnvironment();
  useSettingFocus();
  useScrollToHashCard();

  const visibleRelated = relatedLinks
    ? relatedLinks.filter((link) => configuration.canOpen(link.to))
    : [];
  const jumpLinks = sections?.length
    ? visibleRelated.length > 0
      ? [...sections, { id: 'related-workspaces', label: 'Related' }]
      : sections
    : [];

  return (
    <div className="jobs-settings-body min-h-0 flex-1 overflow-y-auto bg-studio px-4 py-4 sm:px-6 sm:py-5">
      <div className={cn('mx-auto flex w-full flex-col gap-4', wide ? 'max-w-6xl' : 'max-w-5xl')}>
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border-default pb-3.5">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <SettingsHueIcon icon={icon} size="lg" />
            <div className="min-w-0 flex-1">
              <p className="heading-meta text-[var(--jh-ink)]">{eyebrow}</p>
              <h1 className="heading-title m-0 text-foreground">{title}</h1>
              {description ? (
                <p className={cn(chromeText.xs, 'mt-1 max-w-2xl text-foreground-lighter')}>
                  {description}
                </p>
              ) : null}
            </div>
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-1.5">{actions}</div> : null}
        </header>

        {readOnly ? (
          <Admonition
            type="note"
            title="Viewing another account"
            description="Switch back to your own account to edit settings or manage connections."
          />
        ) : null}

        {jumpLinks.length > 1 ? <SettingsSectionNav sections={jumpLinks} /> : null}

        <div className="flex min-w-0 flex-col gap-4">{children}</div>

        {visibleRelated.length > 0 ? (
          <SettingsPanel
            id="related-workspaces"
            title="Related workspaces & records"
            description="Jump straight to the tools and records these settings govern."
          >
            <SettingsLinkList label="Related workspaces" links={visibleRelated} />
          </SettingsPanel>
        ) : null}
      </div>
    </div>
  );
}

/** Horizontal jump-to-section pill bar at the top of multi-section settings pages. */
export function SettingsSectionNav({
  sections,
}: {
  readonly sections: readonly SectionJumpLink[];
}) {
  return (
    <nav aria-label="On this page" className="border-b border-border-default pb-3">
      <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
        {sections.map(({ id, label }) => (
          <li key={id}>
            <a
              href={`#${id}`}
              className={cn(
                chromeText.xs,
                focusRing,
                'inline-flex min-h-8 items-center rounded-[var(--radius)] border border-border-control bg-control px-2.5 font-medium text-foreground-light transition-colors hover:border-border-control-hover hover:bg-surface-75 hover:text-foreground',
              )}
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Bordered settings panel matching ERP's `ErpSection`. */
export function SettingsPanel({
  id,
  title,
  description,
  count,
  actions,
  padded = false,
  className,
  children,
}: {
  readonly id?: string;
  readonly title: string;
  readonly description?: string;
  readonly count?: number;
  readonly actions?: ReactNode;
  readonly padded?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const autoId = useId();
  const titleId = id ? `${id}-title` : `${autoId}-title`;
  return (
    <section
      id={id}
      tabIndex={id ? -1 : undefined}
      aria-labelledby={titleId}
      className={cn(
        'min-w-0 scroll-mt-6 overflow-hidden rounded-[var(--radius)] border border-border-default bg-surface-100',
        className,
      )}
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border-default bg-surface-75 px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 id={titleId} className={cn(chromeText.sm, 'm-0 font-semibold text-ink')}>
              {title}
            </h2>
            {typeof count === 'number' ? (
              <span className="rounded-full bg-panel2 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-ink3">
                {count}
              </span>
            ) : null}
          </div>
          {description ? (
            <p className={cn(chromeText.xs, 'm-0 mt-0.5 text-ink3')}>{description}</p>
          ) : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
      </header>
      <div className={cn(padded && 'p-4')}>{children}</div>
    </section>
  );
}

/** Accessible toggle switch row, discoverable by `useSettingFocus`. */
export function SettingsSwitchRow({
  label,
  hint,
  checked,
  disabled = false,
  onChange,
  className,
}: {
  readonly label: string;
  readonly hint?: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly className?: string;
}) {
  const id = useId();
  return (
    <div
      className={cn(
        'settings-row flex min-w-0 items-center justify-between gap-3 py-1.5',
        className,
      )}
    >
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
        <span className={cn(chromeText.sm, 'block font-medium text-ink')}>{label}</span>
        {hint ? <span className={cn(chromeText.xs, 'block text-ink3')}>{hint}</span> : null}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          focusRing,
          'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors disabled:cursor-not-allowed disabled:opacity-50',
          checked ? 'bg-[var(--jh-solid,var(--accent))]' : 'bg-edge',
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none block size-4 rounded-full bg-white shadow-sm transition-transform',
            checked ? 'translate-x-4' : 'translate-x-0.5',
          )}
        />
      </button>
    </div>
  );
}

/** Compact inline toggle switch for toolbars (e.g. "Current values", "Descriptions"). */
export function ToolbarSwitch({
  label,
  checked,
  onChange,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="inline-flex items-center gap-2">
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cn(
          focusRing,
          'relative inline-flex h-5 w-8 shrink-0 cursor-pointer items-center rounded-full transition-colors',
          checked ? 'bg-[var(--jh-solid,var(--accent))]' : 'bg-edge',
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none block size-3.5 rounded-full bg-white shadow-sm transition-transform',
            checked ? 'translate-x-4' : 'translate-x-0.5',
          )}
        />
      </button>
      <label htmlFor={id} className={cn(chromeText.xs, 'cursor-pointer font-medium text-ink2')}>
        {label}
      </label>
    </div>
  );
}

/** Segmented control matching ERP's `Segments` and `ViewToggle`. */
export function SettingsSegments<T extends string>({
  label,
  options,
  value,
  disabled = false,
  onChange,
}: {
  readonly label: string;
  readonly options: readonly {
    readonly value: T;
    readonly label: string;
    readonly icon?: LucideIcon;
  }[];
  readonly value: T;
  readonly disabled?: boolean;
  readonly onChange: (next: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex flex-wrap items-center gap-0.5 rounded-[var(--radius)] border border-edge bg-panel2/70 p-0.5"
    >
      {options.map((option) => {
        const selected = option.value === value;
        const Icon = option.icon;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={cn(
              focusRing,
              chromeText.xs,
              'inline-flex min-h-7 items-center gap-1.5 rounded-[calc(var(--radius)-2px)] px-2.5 py-1 font-medium transition-colors disabled:opacity-50',
              selected ? 'bg-panel text-ink shadow-xs' : 'text-ink3 hover:text-ink',
            )}
          >
            {Icon ? <Icon aria-hidden="true" className="size-3.5" /> : null}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** Chevron-ended link list for related workspaces and records. */
export function SettingsLinkList({
  label,
  links,
}: {
  readonly label: string;
  readonly links: readonly RelatedSettingsLink[];
}) {
  if (links.length === 0) return null;
  return (
    <ul aria-label={label} className="m-0 flex list-none flex-col divide-y divide-edge p-0">
      {links.map((link) => (
        <li key={link.to}>
          <Link
            to={link.to}
            className={cn(
              focusRing,
              'group flex min-w-0 items-center gap-3 px-4 py-2.5 transition-colors hover:bg-[var(--jh-soft)] motion-reduce:transition-none',
            )}
          >
            <SettingsHueIcon icon={link.icon} size="sm" />
            <span className="min-w-0 flex-1">
              <span className={cn(chromeText.sm, 'block truncate font-medium text-ink')}>
                {link.label}
              </span>
              <span className={cn(chromeText.xs, 'block truncate text-ink3')}>
                {link.description}
              </span>
            </span>
            <ChevronRight
              aria-hidden="true"
              className="size-4 shrink-0 text-ink3 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none rtl:-scale-x-100"
            />
          </Link>
        </li>
      ))}
    </ul>
  );
}
