import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { LockIcon, RotateCcwIcon, SearchIcon } from 'lucide-react';
import { Btn, chromeText, cn, focusRing, Skeleton } from '@linearbits/sdk/ui';
import { ProductAuthGate } from '@/shell/auth/ProductAuthGate';

/** Sticky toolbar with start/end regions (used on Hub, All Settings, and SaveBar). */
export function SettingsToolbar({
  label,
  sticky,
  start,
  end,
  className,
}: {
  readonly label: string;
  readonly sticky?: 'top' | 'bottom';
  readonly start?: ReactNode;
  readonly end?: ReactNode;
  readonly className?: string;
}) {
  return (
    <div
      role="region"
      aria-label={label}
      className={cn(
        'flex flex-wrap items-center justify-between gap-2.5 rounded-[var(--radius)] border border-border-default bg-surface-100/95 px-3 py-2 backdrop-blur-sm',
        sticky === 'top' && 'sticky top-0 z-10',
        sticky === 'bottom' && 'sticky bottom-2 z-10 shadow-sm',
        className,
      )}
    >
      <div className="flex min-w-0 flex-[1_1_16rem] flex-wrap items-center gap-2">{start}</div>
      {end ? <div className="flex flex-wrap items-center gap-2">{end}</div> : null}
    </div>
  );
}

/** Labelled key/value row in a definition list. */
export function FactRow({ label, value }: { readonly label: string; readonly value: ReactNode }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-3 py-1.5">
      <dt className={cn(chromeText.xs, 'shrink-0 text-ink3')}>{label}</dt>
      <dd className={cn(chromeText.sm, 'm-0 min-w-0 truncate text-end text-ink tabular-nums')}>
        {value}
      </dd>
    </div>
  );
}

/** Read-only note explaining why edits are disabled. */
export function ReadOnlyNote({ children }: { readonly children: ReactNode }) {
  return (
    <p
      className={cn(
        chromeText.sm,
        'flex items-center gap-2 rounded-[var(--radius)] border border-border-default bg-surface-75 px-3 py-2 text-foreground-light',
      )}
    >
      <LockIcon aria-hidden="true" className="size-3.5 shrink-0 text-ink3" />
      {children}
    </p>
  );
}

/**
 * Sticky form save bar paired with a `⌘S` / `Ctrl+S` shortcut (matching ERP's
 * `SaveBar` + `PendingChangesBar`).
 */
export function SettingsSaveBar({
  dirty,
  saving,
  saveLabel = 'Save changes',
  disabled = false,
  onSave,
  onDiscard,
}: {
  readonly dirty: boolean;
  readonly saving: boolean;
  readonly saveLabel?: string;
  readonly disabled?: boolean;
  readonly onSave?: () => void;
  readonly onDiscard: () => void;
}) {
  const anchorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!dirty || saving || disabled) return undefined;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (onSave) onSave();
        else anchorRef.current?.closest('form')?.requestSubmit();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dirty, saving, disabled, onSave]);

  return (
    <div ref={anchorRef}>
      <SettingsToolbar
        label="Save changes"
        sticky="bottom"
        start={
          dirty ? (
            <span className={cn(chromeText.xs, 'inline-flex items-center gap-1.5 text-ink2')}>
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-warn" />
              <span>Unsaved changes · ⌘S to save</span>
            </span>
          ) : (
            <span className={cn(chromeText.xs, 'text-ink3')}>All changes saved</span>
          )
        }
        end={
          <>
            <Btn variant="quiet" disabled={!dirty || saving} onClick={onDiscard}>
              <RotateCcwIcon aria-hidden="true" className="size-3.5" />
              Discard changes
            </Btn>
            <Btn
              type={onSave ? 'button' : 'submit'}
              variant="primary"
              disabled={!dirty || disabled}
              loading={saving}
              onClick={onSave}
            >
              {saveLabel}
            </Btn>
          </>
        }
      />
    </div>
  );
}

/** Summary metric tile used at the top of the Settings Hub and Preferences preview. */
export function StatTile({
  label,
  value,
  hint,
  tone = 'neutral',
  to,
}: {
  readonly label: string;
  readonly value: string;
  readonly hint?: string;
  readonly tone?: 'neutral' | 'good' | 'warn';
  readonly to?: string;
}) {
  const body = (
    <div className="flex h-full min-w-0 flex-col gap-0.5">
      <span className={cn(chromeText.xs, 'truncate font-medium text-ink3')}>{label}</span>
      <span
        className={cn(
          'truncate text-base font-semibold leading-snug tabular-nums',
          tone === 'good' ? 'text-good' : tone === 'warn' ? 'text-warn' : 'text-ink',
        )}
      >
        {value}
      </span>
      {hint ? <span className={cn(chromeText.xs, 'truncate text-ink3')}>{hint}</span> : null}
    </div>
  );
  const cls =
    'block min-w-0 rounded-[var(--radius)] border border-edge bg-panel px-3 py-2.5 transition-colors';
  if (to) {
    return (
      <Link
        to={to}
        className={cn(focusRing, cls, 'hover:border-[var(--jh-line)] hover:bg-[var(--jh-soft)]')}
      >
        {body}
      </Link>
    );
  }
  return <div className={cls}>{body}</div>;
}

export function StatTileSkeleton() {
  return (
    <div className="rounded-[var(--radius)] border border-edge bg-panel px-3 py-2.5">
      <Skeleton className="h-3 w-16" />
      <Skeleton className="mt-1.5 h-5 w-24" />
      <Skeleton className="mt-1 h-3 w-28" />
    </div>
  );
}

export function NoMatches({
  title,
  hint,
  onClear,
  clearLabel = 'Clear search',
}: {
  readonly title: string;
  readonly hint: string;
  readonly onClear: () => void;
  readonly clearLabel?: string;
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-[var(--radius)] border border-dashed border-edge bg-panel/60 px-6 py-8 text-center">
      <SearchIcon aria-hidden="true" className="size-5 text-ink3" />
      <p className={cn(chromeText.sm, 'm-0 font-semibold text-ink')}>{title}</p>
      <p className={cn(chromeText.xs, 'm-0 max-w-md text-ink3')}>{hint}</p>
      <Btn variant="quiet" onClick={onClear} className="mt-1">
        {clearLabel}
      </Btn>
    </div>
  );
}

/** Inline sign-in prompt for account-only settings when visited by a guest. */
export function GuestAccountNotice({
  icon,
  title,
  lede,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly lede: string;
}) {
  return (
    <div className="rounded-[var(--radius)] border border-edge bg-panel">
      <ProductAuthGate
        headingLevel="h2"
        variant="pipeline"
        icon={icon}
        eyebrow="Account required"
        title={title}
        lede={lede}
      />
    </div>
  );
}
