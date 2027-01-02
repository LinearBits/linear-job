import { useCallback, useMemo } from 'react';
import { useOptionalEntitlements } from '@linearbits/shared/billing/EntitlementsProvider';
import { hasStaffEntitlements } from '@linearbits/shared/permissions';
import { effectivePlanId, hasFeature, type FeatureKey } from '@/platform/api/billingApi';
import { useAuthOptional } from '@/platform/session/authContext';
import { openAuthDialog } from '@/platform/session/authDialogStore';
import { readSignedInHint } from '../store/auth/signedInHint';
import { useOptionalPremiumUpgrade } from '../store/billing/premiumUpgradeContext';

export function usePersonalizationAccess(options?: {
  source?: string;
  title?: string;
  lede?: string;
  feature?: FeatureKey;
  requiresPro?: boolean;
}) {
  const auth = useAuthOptional();
  const entitlements = useOptionalEntitlements();
  const premiumUpgrade = useOptionalPremiumUpgrade();
  const feature = options?.feature ?? 'personalization';
  const signedIn = Boolean(auth && !auth.isAnonymous && (auth.userId || auth.profile?.id));
  const pending = Boolean(
    auth && (auth.loading || auth.authUnavailable || (!auth.configured && readSignedInHint())),
  );
  const profile = auth?.profile;
  const accountId = profile?.id ?? auth?.userId ?? null;
  const accountBlocked = Boolean(pending || auth?.impersonating);
  const verifiedAccountId =
    auth?.configured && !accountBlocked && !auth.isAnonymous && !profile?.is_anonymous
      ? (profile?.id ?? null)
      : null;
  const effPlan =
    entitlements?.me?.effective_plan_id ??
    effectivePlanId(profile?.plan_id, profile?.subscription_status, profile?.current_period_end);
  const hasSavedFeature =
    entitlements && typeof entitlements.can === 'function'
      ? entitlements.can(feature)
      : hasFeature(
          profile?.plan_id,
          profile?.subscription_status,
          feature,
          hasStaffEntitlements(profile),
          undefined,
          null,
          profile?.current_period_end,
        );
  const canMark = options?.requiresPro
    ? Boolean(hasStaffEntitlements(profile) || effPlan === 'pro')
    : hasSavedFeature;

  const requireAccount = useCallback(() => {
    if (canMark && verifiedAccountId) return true;
    if (!signedIn) {
      openAuthDialog({
        source: options?.source ?? 'jobs-personalization',
      });
      return false;
    }
    if (premiumUpgrade) {
      premiumUpgrade.open({
        source: options?.source ?? 'jobs-personalization',
        planId: 'pro',
        ...(options?.title ? { title: options.title } : {}),
        ...(options?.lede ? { lede: options.lede } : {}),
      });
    }
    return false;
  }, [
    canMark,
    options?.lede,
    options?.source,
    options?.title,
    premiumUpgrade,
    signedIn,
    verifiedAccountId,
  ]);

  return useMemo(
    () => ({
      canMark,
      canSave: !pending && !auth?.impersonating,
      savesToAccount: Boolean(canMark && verifiedAccountId),
      hideForGuest: false,
      needsSignIn: !signedIn,
      pending,
      planUnresolved: pending,
      accountScope: JSON.stringify([accountId, auth?.identityEpoch ?? null]),
      accountId,
      verifiedAccountId,
      accountBlocked,
      requireAccount,
    }),
    [
      accountBlocked,
      accountId,
      auth?.identityEpoch,
      auth?.impersonating,
      canMark,
      pending,
      requireAccount,
      signedIn,
      verifiedAccountId,
    ],
  );
}
