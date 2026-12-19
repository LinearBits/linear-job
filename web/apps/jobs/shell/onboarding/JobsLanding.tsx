import { useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import { track } from '@/lib/analytics/track';
import { JOBS_PATHS } from '@jobs/jobsPaths';

/**
 * Signed-out fallback on `/jobs/get-started`: redirects to the standalone
 * `/jobs/overview` landing page so `LandingShell` is never nested inside
 * the Jobs workspace chrome.
 */
export function JobsLanding() {
  useEffect(() => {
    track('paywall_view', { reason: 'sign-in' });
  }, []);

  return <Navigate to={JOBS_PATHS.overview} replace />;
}
