import { useEffect, useId } from 'react';
import {
  BotIcon,
  CheckIcon,
  CheckCircle2Icon,
  CrownIcon,
  Loader2Icon,
  LogInIcon,
  RefreshCwIcon,
  SparklesIcon,
  TerminalIcon,
  UserRoundIcon,
} from 'lucide-react';
import { track } from '@/lib/analytics/track';
import { planDisplayName } from '@/platform';
import { useAuthOptional } from '@/platform/session/authContext';
import { openAuthDialog } from '@/platform/session/authDialogStore';
import { scrollToBillingAnchor } from '@/lib/navigation/scrollToBillingAnchor';
import { useEntitlements } from '@/hooks/useEntitlements';
import { useOptionalPremiumUpgrade } from '@/store/billing/premiumUpgradeContext';
import { useWorkspaceNavigation } from '@/store/workspace';
import { useOptionalEntitlements } from '@linearbits/shared/billing/EntitlementsProvider';
import { planPayloadUnread } from '@linearbits/shared/billing/helpers';
import { cn } from '@/lib/utils/cn';
import { APPLY_BTN_PRIMARY, APPLY_BTN_SOFT, APPLY_CHIP } from '../applyUi';

const FEATURE = 'auto_apply' as const;

const POINTS = [
  'Single-screen mission cockpit with live ATS stream & batch queue triage',
  'Fills and submits on Greenhouse, Lever, Workday & Ashby from your apply address',
  'Review-before-Submit guardrails, proof screenshots, and conversion funnel metrics',
] as const;

/** An example cockpit queue, clearly labelled as one. */
const EXAMPLE_RUNS = [
  { title: 'Platform Engineer', company: 'Northwind', site: 'Greenhouse', state: 'done' },
  { title: 'Backend Engineer', company: 'Contoso', site: 'Workday', state: 'running' },
  { title: 'Staff SRE', company: 'Fabrikam', site: 'Lever', state: 'you' },
] as const;

const EXAMPLE_LOG = [
  {
    time: '+0.4s',
    tag: 'OPEN',
    text: 'Detected Workday multi-step form (Contoso)',
    tone: 'text-ink2',
  },
  {
    time: '+2.1s',
    tag: 'FILL',
    text: 'Filled 11 profile fields · attached tailored résumé',
    tone: 'text-ink2',
  },
  {
    time: '+3.8s',
    tag: '2FA',
    text: 'Resolved verification code from apply inbox',
    tone: 'text-ink',
  },
  {
    time: '+5.2s',
    tag: 'PROOF',
    text: 'Receipt + screenshot saved (GH-CONF-8412)',
    tone: 'text-good',
  },
] as const;

function RunState({ state }: { state: (typeof EXAMPLE_RUNS)[number]['state'] }) {
  if (state === 'done') {
    return (
      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-good">
        <CheckCircle2Icon className="size-3" aria-hidden />
        SENT
      </span>
    );
  }
  if (state === 'running') {
    return (
      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-ink">
        <Loader2Icon className="size-3 motion-safe:animate-spin" aria-hidden />
        3/5 FILL
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-warn">
      <UserRoundIcon className="size-3" aria-hidden />
      REVIEW
    </span>
  );
}

/**
 * The AI Apply wall for an account without the plan: compact power-user card
 * with what it does, one CTA, and an example cockpit preview clearly marked as an example.
 */
export function AIApplyUpsell({ title, lede }: { title: string; lede: string }) {
  const headingId = useId();
  const { enterProfile } = useWorkspaceNavigation();
  const premiumUpgrade = useOptionalPremiumUpgrade();
  const { minPlan, catalog, ensureCatalog } = useEntitlements();
  const auth = useAuthOptional();
  const entitlements = useOptionalEntitlements();
  const signedIn = !!auth?.profile && !auth.isAnonymous;
  const authSettled = !auth || !auth.loading;
  const checking = !authSettled || (planPayloadUnread(entitlements) && signedIn);
  const unconfirmed = entitlements?.meError === true && signedIn;
  const showPlan = !checking && !unconfirmed;
  const needed = minPlan(FEATURE);
  const planName = planDisplayName(needed, catalog);

  useEffect(() => {
    ensureCatalog();
  }, [ensureCatalog]);
  useEffect(() => {
    if (!showPlan) return;
    track('paywall_view', { feature: FEATURE, reason: signedIn ? 'plan' : 'sign-in' });
  }, [showPlan, signedIn]);

  const upgrade = () => {
    if (!signedIn) {
      openAuthDialog({ tab: 'signup', source: `feature:${FEATURE}` });
      return;
    }
    if (premiumUpgrade) {
      premiumUpgrade.open({
        source: `feature:${FEATURE}`,
        planId: needed,
        eyebrow: `${planName} plan`,
        title,
        lede,
        featureLabel: 'AI Apply',
      });
      return;
    }
    enterProfile();
    scrollToBillingAnchor();
  };

  return (
    <section
      aria-labelledby={headingId}
      className="grid gap-4 rounded-xl border border-[var(--jobs-hairline)] bg-panel p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:p-5"
    >
      <div className="flex min-w-0 flex-col items-start gap-3">
        <span className={cn(APPLY_CHIP, 'text-ink2')}>
          <CrownIcon className="size-3 text-warn" aria-hidden />
          {planName}
        </span>
        <div className="flex flex-col gap-1">
          <h2 id={headingId} className="text-[length:var(--fs-lg,1.125rem)] font-semibold text-ink">
            {checking
              ? 'Checking your plan…'
              : unconfirmed
                ? 'We could not confirm your plan'
                : title}
          </h2>
          <p
            className="max-w-prose text-[length:var(--fs-xs)] leading-relaxed text-ink2"
            {...(checking ? { role: 'status' as const } : {})}
          >
            {checking ? 'Nothing was charged.' : unconfirmed ? 'Nothing was charged.' : lede}
          </p>
        </div>
        {unconfirmed && !checking ? (
          <button
            tabIndex={entitlements?.loading === true ? -1 : 0}
            type="button"
            className={APPLY_BTN_SOFT}
            disabled={entitlements?.loading === true}
            onClick={() => void entitlements?.refresh()}
          >
            <RefreshCwIcon
              className={cn(
                'size-3.5',
                entitlements?.loading === true && 'motion-safe:animate-spin',
              )}
              aria-hidden
            />
            Try again
          </button>
        ) : null}
        {showPlan ? (
          <>
            <ul className="flex flex-col gap-1.5 text-[length:var(--fs-xs)] text-ink2">
              {POINTS.map((point) => (
                <li key={point} className="flex items-start gap-2">
                  <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-good" aria-hidden />
                  {point}
                </li>
              ))}
            </ul>
            <button tabIndex={0} type="button" className={APPLY_BTN_PRIMARY} onClick={upgrade}>
              {signedIn ? (
                <SparklesIcon className="size-3.5" aria-hidden />
              ) : (
                <LogInIcon className="size-3.5" aria-hidden />
              )}
              {signedIn ? `Upgrade to ${planName}` : 'Sign in free'}
            </button>
          </>
        ) : null}
      </div>

      <figure
        className="m-0 flex min-w-0 flex-col overflow-hidden rounded-lg border border-[var(--jobs-hairline)] bg-panel2/40"
        aria-label="Example AI Apply cockpit"
      >
        <figcaption className="flex items-center justify-between gap-2 border-b border-[var(--jobs-hairline)] bg-panel px-2.5 py-1.5 text-[11px] text-ink3">
          <span className="inline-flex items-center gap-1.5 font-medium text-ink2">
            <BotIcon className="size-3.5" aria-hidden />
            AI Apply cockpit
          </span>
          <span className="font-mono text-[11px]">EXAMPLE</span>
        </figcaption>
        <ul className="flex flex-col divide-y divide-[var(--jobs-hairline)] bg-panel">
          {EXAMPLE_RUNS.map((run) => (
            <li key={run.title} className="flex items-center gap-2 px-2.5 py-1.5">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12px] font-medium text-ink">{run.title}</span>
                <span className="block truncate text-[11px] text-ink3">
                  {run.company} · {run.site}
                </span>
              </span>
              <RunState state={run.state} />
            </li>
          ))}
        </ul>
        <div className="border-t border-[var(--jobs-hairline)] bg-[var(--jobs-muted-fill)] px-2.5 py-2 font-mono text-[11px] leading-4">
          <div className="mb-1 flex items-center gap-1 text-ink3">
            <TerminalIcon className="size-3" aria-hidden />
            <span>LIVE EVENT STREAM</span>
          </div>
          {EXAMPLE_LOG.map((line) => (
            <div key={line.time} className="flex items-baseline gap-1.5 truncate">
              <span className="shrink-0 tabular-nums text-ink3">{line.time}</span>
              <span className="shrink-0 font-semibold text-ink2">[{line.tag}]</span>
              <span className={cn('truncate', line.tone)}>{line.text}</span>
            </div>
          ))}
        </div>
      </figure>
    </section>
  );
}
