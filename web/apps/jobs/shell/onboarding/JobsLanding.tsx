import { useEffect, type MouseEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LogIn, Rocket } from 'lucide-react';
import { ProductHero } from '@/components/shared/product-layers/ProductHero';
import { ProductLayers } from '@/components/shared/product-layers/ProductLayers';
import { track } from '@/lib/analytics/track';
import { navigateToAppUrl } from '@/lib/navigation/appRoute';
import { openAuthDialog } from '@/platform/session/authDialogStore';
import { JOBS_PATHS } from '@jobs/jobsPaths';

/**
 * Signed-out `/jobs/get-started`: the suite's hero with the Jobs layer in
 * front. Plain clicks stay client-side: Jobs paths through the router, other
 * products through the shell.
 */
export function JobsLanding() {
  const navigate = useNavigate();

  useEffect(() => {
    track('paywall_view', { reason: 'sign-in' });
  }, []);

  const onLayerLink = (href: string, event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)
      return;
    event.preventDefault();
    if (href === JOBS_PATHS.home || href.startsWith(`${JOBS_PATHS.home}/`)) navigate(href);
    else navigateToAppUrl(href);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <ProductHero
        eyebrow={
          <>
            <Rocket aria-hidden="true" />
            <span>Linear Job · the land-it layer of LinearBits</span>
          </>
        }
        title={
          <>
            Your whole job hunt, <span className="lbx-accent">on rails</span>.
          </>
        }
        lede="Search roles, track every application in one pipeline, tailor résumés and cover letters, and prepare for interviews — set up in four steps on your LinearBits account."
        actions={
          <>
            <button
              type="button"
              className="lbx-btn lbx-btn--primary"
              onClick={() =>
                openAuthDialog({
                  tab: 'signup',
                  source: 'product-gate:pipeline',
                })
              }
            >
              <LogIn aria-hidden="true" />
              Sign in free
            </button>
            <Link to={JOBS_PATHS.search} className="lbx-btn lbx-btn--ghost">
              Browse open roles
            </Link>
          </>
        }
        fine="Sign in, add your résumé, say what you're looking for, and let AI Apply bring you matches."
        layers={<ProductLayers focus="jobs" onNavigate={onLayerLink} />}
      />
    </div>
  );
}
