import { Suspense } from 'react';
import { useLocation } from 'react-router-dom';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useAuth } from '@/platform/session/authContext';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { setJobsAccountScope } from '@jobs/store/jobsAccountScope';
import { JobsOverviewPage } from '@jobs/shell/jobsPages';
import { JobsLayout, JobsPageFallback } from '@jobs/shell/layout/JobsLayout';

/**
 * Session-aware `/jobs` entry layout:
 * - Signed-out visitors on `/jobs` index get the clean Level 2 `JobsOverviewPage`
 *   inside `LandingShell` (no workspace subnav or sidebar rail).
 * - Signed-in members on `/jobs` and every nested Jobs route render inside `JobsLayout`.
 */
export function JobsRootLayout() {
  const runtime = useAppRuntime();
  const { pathname } = useLocation();
  const auth = useAuth();
  const signedIn = useSignedIn();
  const clean = pathname.replace(/\/+$/, '') || '/';

  if (clean === JOBS_PATHS.home) {
    setJobsAccountScope(
      {
        configured: auth.configured,
        loading: auth.loading,
        authUnavailable: auth.authUnavailable,
        userId: auth.userId,
        isAnonymous: auth.isAnonymous,
        impersonating: auth.impersonating,
      },
      runtime,
    );
    if (auth.loading) return <JobsPageFallback label="Loading…" />;
    if (!signedIn) {
      return (
        <Suspense fallback={<JobsPageFallback label="Loading Linear Jobs…" />}>
          <JobsOverviewPage />
        </Suspense>
      );
    }
  }

  return <JobsLayout />;
}
