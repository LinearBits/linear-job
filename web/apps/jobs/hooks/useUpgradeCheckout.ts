import { useCallback } from 'react';
import { FEATURE_LABELS, type FeatureKey } from '@/platform/api/billingApi';
import { DAILY_JOBS_METER } from '@jobs/platform/api/dailyJobLimitSignal';
import { useOptionalPremiumUpgrade } from '@/store/billing/premiumUpgradeContext';

export interface UpgradeCheckoutApi {
  /** Opens Learn's plan checkout for the plan that unlocks `feature`. */
  startUpgrade: () => void;
  /** False outside Learn's checkout provider (isolated tests). */
  available: boolean;
}

/** Upgrade CTA for a gated Jobs feature, routed through Learn's embedded checkout. */
export function useUpgradeCheckout(feature: FeatureKey, source: string): UpgradeCheckoutApi {
  const premiumUpgrade = useOptionalPremiumUpgrade();
  const startUpgrade = useCallback(() => {
    const isAiApply = feature === 'auto_apply';
    premiumUpgrade?.open({
      source: `jobs:${source}`,
      featureLabel: FEATURE_LABELS[feature],
      ...(isAiApply
        ? {
            title: 'Unlock AI Apply with Pro',
            lede: 'AI Apply fills in and submits the applications you pick, from your own apply address.',
          }
        : {}),
      returnPath: `${window.location.pathname}${window.location.search}`,
    });
  }, [feature, premiumUpgrade, source]);
  return { startUpgrade, available: premiumUpgrade !== null };
}

/** Opens the shared Pro dialog for the daily job limit, or null without a host. */
export function useUnlimitedJobsUpgrade(): (() => void) | null {
  const premiumUpgrade = useOptionalPremiumUpgrade();
  const open = useCallback(() => {
    premiumUpgrade?.open({
      source: `feature:${DAILY_JOBS_METER}`,
      featureLabel: 'Unlimited jobs',
      title: 'Add unlimited jobs with Pro',
      lede: 'Add, follow and apply to as many jobs as you want each day. The jobs you already added stay in your pipeline on any plan.',
      returnPath: `${window.location.pathname}${window.location.search}`,
    });
  }, [premiumUpgrade]);
  return premiumUpgrade ? open : null;
}
