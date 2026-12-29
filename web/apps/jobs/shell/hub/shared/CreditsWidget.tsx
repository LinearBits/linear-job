import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SparklesIcon } from 'lucide-react';
import { useAnchoredPopover } from '@linearbits/shared/ui/useAnchoredPopover';
import { relativeTime } from '@linearbits/shared/ui/relativeTime';
import { Button } from '@linearbits/shared/ui/formControls';
import { Skeleton } from '@linearbits/design/components';
import { cn } from '@/lib/utils/cn';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { useAuthOptional } from '@/platform/session/authContext';
import {
  getCredits,
  type CreditLedgerEntry,
  type JobsCredits,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { useCreditsVersion } from './creditsSignal';
import { MenuItem } from './JobsCondense';
import { CREDIT_PLANS_HREF, creditRefillLabel } from './creditsRefill';

const LEDGER_LIMIT = 5;

const REASONS: Record<string, string> = {
  assisted_apply: 'Assisted apply',
  email_apply: 'Applied by email',
  email_apply_refund: 'Email apply refunded',
  ai_apply: 'AI Apply sent an application',
  ai_apply_trial_used: 'AI Apply trial submission',
  ai_apply_duplicate: 'AI Apply (duplicate charge)',
  ai_apply_duplicate_refund: 'Duplicate charge refunded',
  monthly_grant: 'Monthly credits',
  initial_grant: 'Starting credits',
  admin_grant: 'Added by support',
  admin_grant_revoke: 'Removed by support',
  admin_adjustment: 'Adjusted by support',
  credit_debt: 'AI Apply sent with no credit left',
  credit_debt_settled: 'Owed credits taken from monthly credits',
};

/**
 * A ledger line in words. Anything unrecognised is a support correction: never
 * echo the raw reason, which for those rows is an operator's internal note.
 */
function reasonLabel(entry: CreditLedgerEntry): string {
  // Support's manual corrections all reach members as `admin_adjustment`
  // (their notes stay private), so the sign says which way it went.
  const known = entry.reason === 'admin_adjustment' ? undefined : REASONS[entry.reason];
  return known ?? (entry.delta > 0 ? 'Added by support' : 'Adjusted by support');
}

type State = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; credits: JobsCredits };

const nothing = () => undefined;

/** The balance for the signed-in person, read again after a credit is spent. */
function useCredits(onSessionChange: () => void) {
  const signedIn = useSignedIn();
  const userId = useAuthOptional()?.userId ?? null;
  const version = useCreditsVersion();
  const [state, setState] = useState<State>({ phase: 'loading' });
  const requestRef = useRef(0);
  const sessionKey = signedIn ? (userId ?? 'signed-in') : 'signed-out';
  const prevSessionKeyRef = useRef(sessionKey);

  const load = useCallback(() => {
    const id = ++requestRef.current;
    void getCredits().then(
      (credits) => {
        if (id === requestRef.current) setState({ phase: 'ready', credits });
      },
      () => {
        if (id === requestRef.current) setState({ phase: 'error' });
      },
    );
  }, []);

  useEffect(() => {
    const sessionChanged = prevSessionKeyRef.current !== sessionKey;
    prevSessionKeyRef.current = sessionKey;
    if (!signedIn) {
      ++requestRef.current;
      onSessionChange();
      setState({ phase: 'loading' });
      return;
    }
    if (sessionChanged) {
      onSessionChange();
      setState({ phase: 'loading' });
    }
    load();
  }, [load, onSessionChange, sessionKey, signedIn, version]);

  return { signedIn, state, load };
}

/** The credit balance as a row of the ⚙ menu, for widths where the badge does not fit. */
export function CreditsMenuItem({ close }: { close: () => void }) {
  const { signedIn, state } = useCredits(nothing);
  if (!signedIn) return null;
  const hint =
    state.phase === 'ready'
      ? state.credits.unlimited
        ? 'Unlimited'
        : state.credits.aiApplyTrial
          ? `${state.credits.aiApplyTrial.availableBalance} trial submissions · ${state.credits.availableBalance} email credits`
          : `${(state.credits.availableBalance ?? state.credits.balance).toLocaleString()} left · one per application sent`
      : state.phase === 'error'
        ? 'Could not load your balance'
        : 'Loading your balance';
  return (
    <MenuItem
      icon={SparklesIcon}
      label="Application credits"
      hint={hint}
      href={CREDIT_PLANS_HREF}
      close={close}
    />
  );
}

/**
 * Application-credit badge for the Jobs navigation. Reads only
 * `GET /api/jobs/credits` — the ledger that managed and email applies spend from —
 * and explains what a credit is. Credits are not sold separately.
 */
export function CreditsWidget() {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const { signedIn, state, load } = useCredits(close);
  const { anchorRef, panelRef, pos, panelStyle } = useAnchoredPopover({
    open,
    onClose: close,
    align: 'right',
    panelWidth: 300,
  });

  if (!signedIn) return null;

  const credits = state.phase === 'ready' ? state.credits : null;
  const available = credits?.availableBalance ?? credits?.balance ?? 0;
  const availableLabel = available.toLocaleString();
  const badge = credits
    ? credits.unlimited
      ? '∞'
      : availableLabel
    : state.phase === 'error'
      ? '—'
      : null;
  const label = credits
    ? credits.unlimited
      ? 'Application credits: unlimited'
      : `Application credits: ${availableLabel} left`
    : state.phase === 'error'
      ? 'Application credits: could not load'
      : 'Application credits: loading';

  return (
    <>
      <button
        tabIndex={0}
        ref={anchorRef}
        type="button"
        onClick={() => {
          if (!open && credits) load();
          setOpen(!open);
        }}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={label}
        title={`${label}. A credit is used when Jobs sends an application by AI Apply or email.`}
        className={cn(
          'jobs-credits-btn inline-flex h-8 items-center gap-1.5 rounded-theme border border-edge px-2.5 text-[length:var(--fs-xs)] font-medium tabular-nums transition hover:border-accent/40 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring,var(--accent))]',
          credits && !credits.unlimited && available === 0 ? 'text-warn' : 'text-ink2',
        )}
      >
        <SparklesIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />
        {badge ?? (
          <Skeleton
            className="h-3 w-4"
            style={{ background: 'color-mix(in oklab, var(--text) 14%, var(--surface))' }}
          />
        )}
        {credits ? (
          // The count alone ("5") read as a mystery number; wide bars spell it out.
          <span className="jobs-credits-btn__unit" aria-hidden>
            {credits.unlimited ? 'credits' : available === 1 ? 'credit' : 'credits'}
          </span>
        ) : null}
      </button>
      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={panelRef}
              role="dialog"
              aria-label="Application credits"
              style={panelStyle}
              className={cn(
                'fixed z-[80] grid gap-3 overflow-y-auto overscroll-contain rounded-theme border border-edge bg-panel p-3 shadow-theme-md',
                !pos && 'invisible',
              )}
            >
              <div>
                <p className="text-[length:var(--fs-sm)] font-semibold text-ink">
                  {credits?.unlimited
                    ? 'Unlimited application credits'
                    : credits
                      ? `${availableLabel} application credit${available === 1 ? '' : 's'} left`
                      : 'Application credits'}
                </p>
                <p className="mt-1 text-[length:var(--fs-xs)] text-ink3">
                  {credits?.aiApplyTrial
                    ? 'One credit per email application. Your AI Apply trial is separate.'
                    : 'One credit per application sent by AI Apply or email. Assisted Apply, kits and tracking are free.'}
                </p>
                {credits?.aiApplyTrial ? (
                  <p className="mt-1 text-[length:var(--fs-xs)] text-ink2">
                    AI Apply trial · {credits.aiApplyTrial.availableBalance} of{' '}
                    {credits.aiApplyTrial.limit} left
                    {credits.aiApplyTrial.reserved > 0
                      ? ` · ${credits.aiApplyTrial.reserved} held`
                      : ''}
                    . This trial does not renew.
                  </p>
                ) : null}
                {credits && !credits.unlimited && credits.reserved > 0 ? (
                  <p className="mt-1 text-[length:var(--fs-xs)] text-ink3">
                    AI Apply runs in progress are holding {credits.reserved.toLocaleString()} of
                    your {credits.balance.toLocaleString()}.
                  </p>
                ) : null}
                {credits &&
                !credits.unlimited &&
                credits.monthlyAllowance === null &&
                available === 0 ? (
                  <p className="mt-1 text-[length:var(--fs-xs)] text-ink3">
                    <a href={CREDIT_PLANS_HREF} className="underline underline-offset-2">
                      Get more credits
                    </a>
                  </p>
                ) : null}
                {credits && !credits.unlimited && credits.monthlyAllowance !== null ? (
                  <p className="mt-1 text-[length:var(--fs-xs)] text-ink3">
                    {credits.monthlyAllowance > 0
                      ? `Your plan adds ${credits.monthlyAllowance.toLocaleString()} each month, next on ${creditRefillLabel()}.`
                      : 'Your plan has no monthly refill.'}{' '}
                    <a href={CREDIT_PLANS_HREF} className="underline underline-offset-2">
                      Compare plans
                    </a>
                  </p>
                ) : null}
              </div>
              {state.phase === 'error' ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[length:var(--fs-xs)] text-bad">
                    Your balance could not be loaded.
                  </span>
                  <Button size="xs" onClick={load}>
                    Retry
                  </Button>
                </div>
              ) : null}
              {credits?.ledgerUnavailable ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[length:var(--fs-xs)] text-ink3">
                    Recent activity could not be loaded.
                  </span>
                  <Button size="xs" onClick={load}>
                    Retry activity
                  </Button>
                </div>
              ) : null}
              {credits && credits.ledger.length > 0 ? (
                <div className="grid gap-1">
                  <p className="text-[length:var(--fs-xs)] font-medium text-ink3">
                    Recent activity
                  </p>
                  <ul className="grid gap-1">
                    {credits.ledger.slice(0, LEDGER_LIMIT).map((entry) => (
                      <li
                        key={entry.id}
                        className="flex items-center gap-2 text-[length:var(--fs-xs)]"
                      >
                        <span className="min-w-0 flex-1 truncate text-ink2">
                          {reasonLabel(entry)}
                        </span>
                        <span className="shrink-0 whitespace-nowrap text-ink3">
                          {relativeTime(entry.createdAt)}
                        </span>
                        <span
                          className={cn(
                            'shrink-0 whitespace-nowrap text-right font-medium tabular-nums',
                            entry.delta < 0 ? 'text-ink2' : 'text-good',
                          )}
                        >
                          {entry.reason === 'ai_apply_trial_used'
                            ? '−1 trial'
                            : entry.delta > 0
                              ? `+${entry.delta.toLocaleString()}`
                              : entry.delta < 0
                                ? `−${Math.abs(entry.delta).toLocaleString()}`
                                : '0'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
