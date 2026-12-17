import { useEffect } from 'react';
import { track } from '@/lib/analytics/track';
import { JobsOverviewPage } from './JobsOverviewPage';

/**
 * Signed-out fallback on `/jobs/get-started`: delegates straight to the unified
 * Level 2 `JobsOverviewPage` so there is only one Jobs landing experience.
 */
export function JobsLanding() {
  useEffect(() => {
    track('paywall_view', { reason: 'sign-in' });
  }, []);

  return <JobsOverviewPage />;
}
