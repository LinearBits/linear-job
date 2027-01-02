import { useMemo } from 'react';
import { useOptionalEntitlements } from '@linearbits/shared/billing/EntitlementsProvider';
import { hasStaffEntitlements } from '@linearbits/shared/permissions';
import { useAuthOptional } from '@/platform/session/authContext';
import {
  effectivePlanId,
  entitlementsFor,
  hasFeature,
  minPlanForFeature,
  normalizePlanId,
  type BillingPlan,
  type FeatureKey,
  type PlanId,
} from '@/platform/api/billingApi';

export interface EntitlementsApi {
  planId: PlanId;
  effectivePlanId: PlanId;
  subscriptionStatus: string;
  hasAdminAccess: boolean;
  isAdmin: boolean;
  catalog: BillingPlan[];
  billingEnabled: boolean;
  loading: boolean;
  entitlements: Partial<Record<FeatureKey, boolean>>;
  can: (feature: FeatureKey) => boolean;
  minPlan: (feature: FeatureKey) => PlanId;
  ensureCatalog: () => void;
}

export function invalidateBillingPlansCache(): void {}

export function useEntitlements(): EntitlementsApi {
  const shared = useOptionalEntitlements();
  const auth = useAuthOptional();
  const profile = auth?.profile;
  return useMemo(() => {
    const sharedCompat = shared as
      | (typeof shared & { planId?: unknown; effectivePlanId?: unknown })
      | null;
    const planId = normalizePlanId(sharedCompat?.planId ?? shared?.me?.plan_id ?? profile?.plan_id);
    const subStatus = shared?.me?.subscription_status ?? profile?.subscription_status ?? 'inactive';
    const eff = normalizePlanId(
      sharedCompat?.effectivePlanId ??
        shared?.me?.effective_plan_id ??
        effectivePlanId(planId, subStatus, profile?.current_period_end),
    );
    const isAdmin = Boolean(profile?.is_admin || hasStaffEntitlements(profile));
    const catalog = (shared?.fullCatalog?.plans as BillingPlan[] | undefined) ?? [];
    return {
      planId,
      effectivePlanId: eff,
      subscriptionStatus: subStatus,
      hasAdminAccess: isAdmin,
      isAdmin,
      catalog,
      billingEnabled: shared?.billingEnabled ?? true,
      loading: shared?.loading ?? false,
      entitlements: entitlementsFor(eff, catalog),
      can: (feature: FeatureKey) =>
        shared && typeof shared.can === 'function'
          ? shared.can(feature)
          : hasFeature(
              planId,
              subStatus,
              feature,
              isAdmin,
              catalog,
              null,
              profile?.current_period_end,
            ),
      minPlan: (feature: FeatureKey) => minPlanForFeature(feature, catalog),
      ensureCatalog: () => {
        shared?.ensureCatalog?.();
      },
    };
  }, [profile, shared]);
}
