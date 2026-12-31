import { useMemo } from 'react';
import type { FeatureKey, PlanId } from '@/platform/api/billingApi';
import { useEntitlements } from '../../../../hooks/useEntitlements';
import { useAuthOptional } from '@/platform/session/authContext';

export interface FeaturePlanAccess {
  open: boolean;
  locked: boolean;
  minPlan: PlanId;
  sessionExpired: boolean;
}

export function useFeaturePlanAccess(feature: FeatureKey): FeaturePlanAccess {
  const { can, minPlan, loading } = useEntitlements();
  const auth = useAuthOptional();
  return useMemo(() => {
    const allowed = loading || can(feature);
    return {
      open: allowed,
      locked: !allowed,
      minPlan: minPlan(feature),
      sessionExpired: Boolean(!loading && auth && auth.isAnonymous),
    };
  }, [auth, can, feature, loading, minPlan]);
}
