import { useEffect, useId } from 'react';
import { Bot, Check, CheckCircle2, Crown, Loader2, LogIn, Sparkles, UserRound } from 'lucide-react';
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
import { APPLY_BTN_PRIMARY, APPLY_CHIP } from '../applyUi';

const FEATURE = 'auto_apply' as const;

const POINTS = [
  'Queues roles that match your preferences and default résumé',
  'Fills and submits on employer sites from your apply address',
  'You approve each match, and every run keeps a receipt',
] as const;

/** An example queue, labelled as one: what the workspace looks like once it runs. */
const EXAMPLE_RUNS = [
  { title: 'Platform Engineer', company: 'Northwind', site: 'Greenhouse', state: 'done' },
  { title: 'Backend Engineer', company: 'Contoso', site: 'Workday', state: 'running' },
  { title: 'Staff SRE', company: 'Fabrikam', site: 'Lever', state: 'you' },
] as const;

function RunState({ state }: { state: (typeof EXAMPLE_RUNS)[number]['state'] }) {
  if (state === 'done') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-good">
        <CheckCircle2 className="size-3" aria-hidden />
        Submitted
      </span>
    );
  }
  if (state === 'running') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-ink2">
        <Loader2 className="size-3 motion-safe:animate-spin" aria-hidden />
        Filling form
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-warn">
      <UserRound className="size-3" aria-hidden />
      Needs you
    </span>
  );
}

/**
 * The AI Apply wall for an account without the plan: one compact card with
 * what it does, one action, and an example queue clearly marked as an example.
 * Mirrors ProductPlanGate's plan states (checking, unconfirmed, guest) without
 * its full-page hero.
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
      className="grid gap-4 rounded-xl border border-[var(--jobs-hairline)] bg-panel p-4 md:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] md:p-5"
    >
      <div className="flex min-w-0 flex-col items-start gap-3">
        <span className={cn(APPLY_CHIP, 'text-ink2')}>
          <Crown className="size-3 text-warn" aria-hidden />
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
            {checking
              ? 'Nothing was charged.'
              : unconfirmed
                ? 'Nothing was charged. Reload the page to try again.'
                : lede}
          </p>
        </div>
        {showPlan ? (
          <>
            <ul className="flex flex-col gap-1.5 text-[length:var(--fs-xs)] text-ink2">
              {POINTS.map((point) => (
                <li key={point} className="flex items-start gap-2">
                  <Check className="mt-0.5 size-3.5 shrink-0 text-good" aria-hidden />
                  {point}
                </li>
              ))}
            </ul>
            <button type="button" className={APPLY_BTN_PRIMARY} onClick={upgrade}>
              {signedIn ? (
                <Sparkles className="size-3.5" aria-hidden />
              ) : (
                <LogIn className="size-3.5" aria-hidden />
              )}
              {signedIn ? `Upgrade to ${planName}` : 'Sign in free'}
            </button>
          </>
        ) : null}
      </div>
      <figure
        className="m-0 flex min-w-0 flex-col gap-2 rounded-lg border border-[var(--jobs-hairline)] bg-panel2/50 p-3"
        aria-label="Example AI Apply queue"
      >
        <figcaption className="flex items-center justify-between gap-2 text-[11px] text-ink3">
          <span className="inline-flex items-center gap-1.5 font-medium text-ink2">
            <Bot className="size-3.5" aria-hidden />
            AI Apply queue
          </span>
          <span>Example</span>
        </figcaption>
        <ul className="flex flex-col divide-y divide-[var(--jobs-hairline)] rounded-md border border-[var(--jobs-hairline)] bg-panel">
          {EXAMPLE_RUNS.map((run) => (
            <li key={run.title} className="flex items-center gap-2 px-2.5 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[length:var(--fs-xs)] font-medium text-ink">
                  {run.title}
                </span>
                <span className="block truncate text-[11px] text-ink3">
                  {run.company} · {run.site}
                </span>
              </span>
              <RunState state={run.state} />
            </li>
          ))}
        </ul>
      </figure>
    </section>
  );
}
