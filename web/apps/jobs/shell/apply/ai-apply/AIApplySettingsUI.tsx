import { useId, type ReactNode } from 'react';
import { InfoIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';

/** Help behind a small info mark: a hover tooltip, and read aloud in full. */
export function HelpTip({ text, className }: { text: string; className?: string | undefined }) {
  return (
    <span
      title={text}
      className={cn('inline-flex cursor-help align-[-2px] text-ink3 hover:text-ink2', className)}
    >
      <InfoIcon className="size-3.5" aria-hidden />
      <span className="sr-only">{text}</span>
    </span>
  );
}

/**
 * One Setup section: a short title (help in a tooltip), optional actions, and
 * a bordered column of rows. Sections stack in one settings column.
 */
export function SettingsSection({
  id,
  title,
  help,
  actions,
  children,
  className,
}: {
  id?: string | undefined;
  title: string;
  help?: string | undefined;
  actions?: ReactNode;
  children: ReactNode;
  className?: string | undefined;
}) {
  const headingId = useId();
  return (
    <section
      id={id}
      tabIndex={id ? -1 : undefined}
      aria-labelledby={headingId}
      className={cn(
        'min-w-0',
        id ? 'scroll-mt-24 @4xl/settings:scroll-mt-3' : 'scroll-mt-3',
        className,
      )}
    >
      <div className="flex min-h-8 min-w-0 items-center justify-between gap-2 px-0.5 pb-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <h2
            id={headingId}
            className="truncate text-[length:var(--fs-xs)] font-semibold tracking-[-0.01em] text-ink"
          >
            {title}
          </h2>
          {help ? <HelpTip text={help} /> : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
      </div>
      <div className="flex min-w-0 flex-col divide-y divide-[var(--jobs-hairline)] rounded-xl border border-[var(--jobs-hairline)] bg-panel">
        {children}
      </div>
    </section>
  );
}

/** A label (and optional one-line description or tooltip) beside its control. */
export function SettingsRow({
  label,
  description,
  help,
  inline = false,
  children,
  className,
}: {
  label: ReactNode;
  description?: ReactNode;
  help?: string | undefined;
  /** Keep the control beside the label on phones too (switches). */
  inline?: boolean;
  children?: ReactNode;
  className?: string | undefined;
}) {
  return (
    <div
      className={cn(
        'flex min-w-0 gap-1.5 px-3.5 py-2.5 sm:gap-4',
        inline
          ? 'flex-row items-center justify-between gap-3'
          : 'flex-col sm:flex-row sm:items-center sm:justify-between',
        className,
      )}
    >
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-[length:var(--fs-xs)] font-medium text-ink">
          {label}
          {help ? <HelpTip text={help} /> : null}
        </p>
        {description ? (
          <div className="mt-0.5 text-[12px] leading-4 text-ink3">{description}</div>
        ) : null}
      </div>
      {children ? (
        <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-1.5 sm:justify-end">
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** Free-form content inside a section (lists, forms, panels). */
export function SettingsBlock({
  children,
  className,
}: {
  children: ReactNode;
  className?: string | undefined;
}) {
  return <div className={cn('flex min-w-0 flex-col gap-2 px-3.5 py-3', className)}>{children}</div>;
}

/** An on/off switch named by its row label. */
export function SettingsSwitch({
  checked,
  label,
  disabled,
  onChange,
}: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="relative inline-flex cursor-pointer items-center">
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        className="peer sr-only"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span
        aria-hidden
        className={cn(
          'inline-flex h-4.5 w-8 shrink-0 items-center rounded-full p-0.5 transition peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--jh-glow)] peer-disabled:opacity-60',
          checked ? 'bg-accent' : 'bg-edge',
        )}
      >
        <span
          className={cn(
            'size-3.5 rounded-full bg-white transition-transform',
            checked ? 'translate-x-3.5' : 'translate-x-0',
          )}
        />
      </span>
    </label>
  );
}
