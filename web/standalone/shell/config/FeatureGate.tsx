import type { ReactNode } from 'react';
import type { FeatureFlagKey } from '@/lib/siteConfig';
import { useSiteConfig } from '@/platform/config/siteConfigContext';
import { useFeatureGate } from '@/platform/config/useSiteConfigFeatures';

/**
 * Render `children` only while every listed flag is effective.
 *
 * The one-liner for putting a surface behind a flag. It exists because the
 * hand-rolled version kept being written twice and gated once: the header and
 * sidebar gated `/calendly` and `/learn/plans`, while the profile page and the
 * account menu handed out the same destinations ungated, so turning a product
 * off left buttons that led straight to "… is unavailable".
 *
 * Waits for the config to settle before painting, for the same reason
 * `RouteGuard` does — flags fail open, so acting while unresolved mounts a
 * disabled surface and runs its effects before yanking it away.
 */
export function FeatureGate({
  flags,
  children,
  fallback = null,
  whileResolving = null,
}: {
  flags: readonly FeatureFlagKey[];
  children: ReactNode;
  fallback?: ReactNode;
  whileResolving?: ReactNode;
}): ReactNode {
  const { settled } = useSiteConfig();
  const gate = useFeatureGate();
  // An empty gate has nothing to wait for, and `whileResolving` would otherwise
  // withhold a subtree nobody asked to gate.
  if (!settled && flags.length > 0) return whileResolving;
  return gate(flags) ? children : fallback;
}

export { useFeatureGate };
