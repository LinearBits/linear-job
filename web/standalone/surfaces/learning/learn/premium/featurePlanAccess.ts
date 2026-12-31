import { useCallback, useMemo } from 'react';
import { FEATURE_LABELS, planDisplayName, type FeatureKey } from '@/platform';
import { useEntitlements } from '../../../../hooks/useEntitlements';
import { useAuthOptional } from '@/platform/session/authContext';
import { openAuthDialog } from '@/platform/session/authDialogStore';
import { useOptionalPremiumUpgrade } from '../../../../store/billing/premiumUpgradeContext';
import { useFeaturePlanAccess } from './featurePlanLock';

export { useFeaturePlanAccess } from './featurePlanLock';

export function useFeaturePlanPrompt(
  feature: FeatureKey,
  source: string,
): { locked: boolean; prompt: () => void; planName: string } {
  const access = useFeaturePlanAccess(feature);
  const { catalog } = useEntitlements();
  const auth = useAuthOptional();
  const upgrade = useOptionalPremiumUpgrade();
  const planName = planDisplayName(access.minPlan, catalog);
  const label = FEATURE_LABELS[feature];

  const prompt = useCallback(() => {
    if (!auth || auth.isAnonymous) {
      openAuthDialog({
        source: `${source}-plan`,
      });
      return;
    }
    upgrade?.open({
      source: `${source}-plan`,
      planId: access.minPlan,
      title: `${label} comes with ${planName}`,
      lede: `${label} is included in the ${planName} plan.`,
    });
  }, [access.minPlan, auth, label, planName, source, upgrade]);

  return useMemo(
    () => ({ locked: access.locked, prompt, planName }),
    [access.locked, planName, prompt],
  );
}
