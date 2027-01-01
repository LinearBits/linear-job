import { useEffect, useState } from 'react';
import { EyeIcon, SparklesIcon } from 'lucide-react';
import { Notice } from '@linearbits/design/components';
import { Button } from '@linearbits/shared/ui/formControls';
import { LocalSaveNotice } from './LocalSaveNotice';
import { useAuth } from '@/platform/session/authContext';
import { useEntitlements } from '@/shell/jobsHostSeam';
import { useUpgradeCheckout } from '@jobs/hooks/useUpgradeCheckout';
import { planDisplayName, type FeatureKey } from '@/platform/api/billingApi';

/**
 * Shown when a visitor can browse a paid module but cannot save.
 * Guests get a sign-in CTA; signed-in free users get an upgrade CTA.
 */
export function ViewOnlyBanner({
  feature,
  featureKey,
  floating = false,
}: {
  feature: string;
  featureKey: FeatureKey;
  /** Dock the guest sign-in notice to the bottom-right of the viewport as a closeable toast. */
  floating?: boolean;
}) {
  const { isAnonymous } = useAuth();
  const { minPlan, catalog, ensureCatalog } = useEntitlements();
  const { startUpgrade, available } = useUpgradeCheckout(featureKey, 'view-only-banner');
  useEffect(() => {
    ensureCatalog();
  }, [ensureCatalog]);
  const planName = planDisplayName(minPlan(featureKey), catalog);

  if (isAnonymous) {
    return <LocalSaveNotice feature={feature} floating={floating} />;
  }

  return (
    <SignedInViewOnlyNotice
      feature={feature}
      planName={planName}
      floating={floating}
      onUpgrade={available ? startUpgrade : null}
    />
  );
}

/**
 * A signed-in free member's notice. Docked, it is a small closeable toast like
 * the guest one (it used to ignore `floating` and sit in the page flow).
 */
function SignedInViewOnlyNotice({
  feature,
  planName,
  floating,
  onUpgrade,
}: {
  feature: string;
  planName: string;
  floating: boolean;
  onUpgrade: (() => void) | null;
}) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  return (
    <div
      className={
        floating
          ? 'view-only-banner pointer-events-none fixed bottom-4 end-4 z-[var(--z-chrome,40)] w-[min(24rem,calc(100vw-2rem))]'
          : 'view-only-banner px-4 py-3 sm:px-6'
      }
    >
      <Notice
        {...(floating ? {} : { badge: 'This device' })}
        badgeTone="warning"
        title={`${feature} saves on this device`}
        description={<>Upgrade to {planName} to keep it in your account on every device.</>}
        compact={floating}
        className={floating ? 'pointer-events-auto shadow-2xl' : 'max-w-md'}
        {...(floating
          ? {}
          : {
              media: (
                <div className="rounded-lg border border-warn/30 bg-surface-2 p-2 text-warn">
                  <EyeIcon className="h-4 w-4" aria-hidden />
                </div>
              ),
            })}
        actions={
          onUpgrade ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={onUpgrade}
              className="w-min border border-border bg-card hover:bg-muted"
            >
              <SparklesIcon className="h-3.5 w-3.5" />
              Upgrade to {planName}
            </Button>
          ) : null
        }
        {...(floating ? { onDismiss: () => setDismissed(true) } : {})}
      />
    </div>
  );
}
