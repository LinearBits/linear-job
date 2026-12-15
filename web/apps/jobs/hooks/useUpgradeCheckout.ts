import { useCallback } from 'react';
import { FEATURE_LABELS, type FeatureKey } from '@/platform/api/billingApi';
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
            lede: 'AI Apply matches roles, fills and submits applications from your apply address, and wakes your Chrome runner automatically.',
          }
        : {}),
      returnPath: `${window.location.pathname}${window.location.search}`,
    });
  }, [feature, premiumUpgrade, source]);
  return { startUpgrade, available: premiumUpgrade !== null };
}
