import { pagePath } from '@/lib/navigation/appRoute';

/**
 * Monthly apply credits are granted per UTC calendar month
 * (`monthlyCreditPeriodRef` in backend/jobs/entitlement.go),
 * so the next allotment lands at 00:00 UTC on the 1st.
 */
export function nextCreditRefill(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

/** "Dec 1" — the refill day in the viewer's locale, read in UTC. */
export function creditRefillLabel(now: Date = new Date()): string {
  return nextCreditRefill(now).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/** Learn's plans page: the plan decides the monthly allotment. */
export const CREDIT_PLANS_HREF = pagePath('pricing');

/** Out-of-credits line with the refill date and the way to get more. */
export function OutOfCreditsNotice({
  className,
  monthlyAllowance,
  heldByRuns,
}: {
  className?: string;
  monthlyAllowance?: number | null;
  heldByRuns?: boolean;
}) {
  return (
    <p className={className}>
      {heldByRuns ? (
        'Your remaining application credits are held by open AI Apply runs. '
      ) : (
        <>
          You’re out of application credits.{' '}
          {monthlyAllowance === 0
            ? 'Your current plan has no monthly refill. '
            : `More arrive on ${creditRefillLabel()}. `}
        </>
      )}
      <a href={CREDIT_PLANS_HREF} className="underline underline-offset-2">
        Compare monthly credits by plan
      </a>
      . Saving and tracking roles stay free.
    </p>
  );
}

/** Short tooltip form for disabled apply buttons. */
export function outOfCreditsTitle(monthlyAllowance?: number | null, heldByRuns?: boolean): string {
  if (heldByRuns) return 'Your remaining application credits are held by open AI Apply runs';
  if (monthlyAllowance === 0)
    return 'Out of application credits. Your current plan has no monthly refill';
  return `Out of application credits — more arrive on ${creditRefillLabel()}, or upgrade your plan`;
}
