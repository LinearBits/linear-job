import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BriefcaseBusinessIcon, Loader2Icon, UserRoundIcon } from 'lucide-react';
import { profileCanAccessModule } from '@linearbits/shared/permissions';
import { relativeTime } from '@linearbits/shared/ui/relativeTime';
import { cn } from '@linearbits/shared/ui/cn';
import {
  formatDateTime,
  READABLE_DATE_TIME,
  CreditSheet,
  useAuth,
  consoleChrome,
  btnCls,
  dangerCls,
  Field,
  inputCls,
  Dialog,
  useAdminModulePermission,
} from './host';
import { companyLogoSrc } from './jobsAdminApi';

export const FILTER_BAR_CLASS =
  'flex shrink-0 flex-wrap items-center gap-1.5 border-b border-[color:color-mix(in_srgb,var(--border)_70%,transparent)] bg-[color:color-mix(in_srgb,var(--surface)_40%,transparent)] px-3 py-2';

export const FOOTER_CLASS =
  'flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[color:color-mix(in_srgb,var(--border)_70%,transparent)] bg-[color:color-mix(in_srgb,var(--surface)_40%,transparent)] px-3 py-1.5 text-[11px] text-ink3';

export const LINK_CLASS =
  'text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_40%,transparent)]';

/** Returns a safe http(s) URL string without embedded credentials, or undefined. */
export function publicEvidenceUrl(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

export type BadgeTone = 'good' | 'warn' | 'bad' | 'info' | 'neutral';

const BADGE_TONE: Record<BadgeTone, string> = {
  good: 'border-[color:color-mix(in_srgb,var(--good)_35%,transparent)] text-good',
  warn: 'border-[color:color-mix(in_srgb,var(--warn)_40%,transparent)] text-warn',
  bad: 'border-[color:color-mix(in_srgb,var(--bad)_35%,transparent)] text-bad',
  info: 'border-[color:color-mix(in_srgb,var(--accent)_35%,transparent)] text-accent',
  neutral: '',
};

export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={cn(consoleChrome.badge, BADGE_TONE[tone])}>{children}</span>;
}

/** A relative time with the exact stamp on hover; a dash when there is none. */
export function When({ iso, empty = '—' }: { iso: string | null | undefined; empty?: string }) {
  if (!iso) return <span className="text-ink3">{empty}</span>;
  return (
    <time
      dateTime={iso}
      title={formatDateTime(iso, READABLE_DATE_TIME)}
      className="whitespace-nowrap tabular-nums text-ink2"
    >
      {relativeTime(iso)}
    </time>
  );
}

/** "51–100 of 240", or "No rows". */
export function RangeLine({
  offset,
  count,
  total,
  noun,
}: {
  offset: number;
  count: number;
  total: number;
  noun: string;
}) {
  if (total === 0 || count === 0) return <span>No {noun}</span>;
  return (
    <span>
      {(offset + 1).toLocaleString()}–{(offset + count).toLocaleString()} of{' '}
      {total.toLocaleString()} {noun}
    </span>
  );
}

/**
 * The last page that still holds rows when `page` came back empty past the end
 * (its last row was just resolved, or a stale `?page=` link) — the first page
 * when nothing is left at all; null otherwise.
 */
export function lastPageIfPastEnd(
  page: number,
  count: number,
  total: number,
  pageSize: number,
): number | null {
  if (page === 0 || count > 0) return null;
  const last = Math.max(0, Math.ceil(Math.max(0, total) / pageSize) - 1);
  return last < page ? last : null;
}

export function CompanyLogo({ name, logoUrl }: { name: string; logoUrl: string }) {
  const src = companyLogoSrc(logoUrl);
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);
  if (src && !broken) {
    return (
      <span className="grid size-7 shrink-0 place-items-center overflow-hidden rounded-md border border-edge bg-panel">
        <img
          src={src}
          alt=""
          loading="lazy"
          className="size-full object-contain"
          onError={() => setBroken(true)}
        />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="grid size-7 shrink-0 place-items-center rounded-md bg-[color:color-mix(in_srgb,var(--accent)_15%,transparent)] text-[11px] font-semibold text-accent"
    >
      {name.trim().charAt(0).toUpperCase() || '?'}
    </span>
  );
}

/**
 * The member a row belongs to, with the two places an operator goes next: the
 * account (Accounts view) and its Jobs credit ledger (Revenue view, which is
 * the platform owner). Each appears only to an operator whose grant opens it.
 */
export function useMemberLinks() {
  const { profile } = useAuth();
  const canOpenAccounts = profileCanAccessModule(profile, 'users', 'view');
  const canReadCredits = profileCanAccessModule(profile, 'billing', 'view');
  const canAdjustCredits = useAdminModulePermission('billing', 'manage');
  const [credits, setCredits] = useState<{ id: string; label: string } | null>(null);

  const member = useCallback(
    (profileId: string, label: string): ReactNode => (
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="block max-w-[16rem] truncate text-ink" title={label || profileId}>
          {label || <span className="font-mono text-[11px] text-ink3">{profileId}</span>}
        </span>
        {profileId && (canOpenAccounts || canReadCredits) ? (
          <span className="flex flex-wrap items-center gap-2 text-[11px]">
            {canOpenAccounts ? (
              <Link
                to={`/admin/users?open=${encodeURIComponent(profileId)}`}
                onClick={(event) => event.stopPropagation()}
                className={cn(LINK_CLASS, 'inline-flex items-center gap-1')}
              >
                <UserRoundIcon className="h-3 w-3" aria-hidden="true" />
                Account
              </Link>
            ) : null}
            {canReadCredits ? (
              <button
                tabIndex={0}
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  setCredits({ id: profileId, label: label || profileId });
                }}
                className={cn(LINK_CLASS, 'inline-flex items-center gap-1')}
              >
                <BriefcaseBusinessIcon className="h-3 w-3" aria-hidden="true" />
                Jobs credits
              </button>
            ) : null}
          </span>
        ) : null}
      </span>
    ),
    [canOpenAccounts, canReadCredits],
  );

  const sheet = (
    <CreditSheet
      open={credits !== null}
      onClose={() => setCredits(null)}
      userId={credits?.id ?? ''}
      userLabel={credits?.label ?? ''}
      canAdjust={canAdjustCredits}
    />
  );

  return { member, sheet };
}

/**
 * A destructive confirmation the operator has to type through: for actions
 * that take a lot with them (a board and every role it listed).
 */
export function TypedConfirmDialog({
  open,
  onClose,
  title,
  description,
  expected,
  confirmLabel,
  onConfirm,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  /** What the operator must type, exactly. */
  expected: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
  children?: ReactNode;
}) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const hintId = useId();
  useEffect(() => {
    if (!open) return;
    setTyped('');
    setBusy(false);
    setError('');
  }, [open]);
  const matches = typed.trim() === expected;
  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      await onConfirm();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={busy ? () => undefined : onClose}
      title={title}
      description={description}
      footer={
        <>
          <button
            tabIndex={busy ? -1 : 0}
            type="button"
            className={btnCls}
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            tabIndex={busy || !matches ? -1 : 0}
            type="button"
            className={dangerCls}
            disabled={busy || !matches}
            onClick={() => void confirm()}
          >
            {busy ? <Loader2Icon className="h-3.5 w-3.5 animate-spin" /> : null}
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="space-y-2.5">
        {children}
        <Field label={`Type ${expected} to confirm`}>
          <input
            className={cn(inputCls, 'font-mono')}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            aria-describedby={hintId}
          />
        </Field>
        <p id={hintId} className="sr-only">
          The confirm button unlocks once the text matches.
        </p>
        {error ? (
          <p role="alert" className="text-xs text-bad">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
