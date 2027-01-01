import { RolesDialogHost } from '@jobs/shell/roles/rolesDialogStore';
import { Suspense, useEffect, useMemo } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import {
  pageTitle,
  TOUR_ANCHORS,
  tourAnchor,
  useDocumentTitle,
  useJobSearchPrefsSync,
} from '@/shell/jobsHostSeam';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useAuth } from '@/platform/session/authContext';
import { ErrorBoundary } from '@/shell/ErrorBoundary';
import {
  AppHeaderActions,
  AppHeaderContextPortal,
  useAppHeaderActionsAvailable,
} from '@/shell/AppHeaderContext';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { useUnsavedNavigationGuard } from '@jobs/hooks/useUnsavedEdits';
import { setJobsAccountScope } from '@jobs/store/jobsAccountScope';
import { clearDailyJobLimit } from '@jobs/platform/api/dailyJobLimitSignal';
import { clearJobsAccessDenied, useJobsAccessDenied } from '@jobs/platform/api/jobsAccessSignal';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { JobsRightRail } from '@jobs/shell/studio/JobsRightRail';
import { JobsNavDrawer } from '@jobs/shell/studio/JobsNavDrawer';
import { JobsStudioBar } from '@jobs/shell/studio/JobsStudioBar';
import { JobsStudioProvider } from '@jobs/shell/studio/JobsStudioContext';
import { JobsHeaderTools } from '@jobs/shell/studio/JobsHeaderTools';
import { JobsTopBar } from '@jobs/shell/studio/JobsTopBar';
import { PrivateRemindersProvider } from '@jobs/shell/privateWorkspace/PrivateReminders';
import { MailOutboxBar } from '@jobs/shell/pipeline/inbox/MailOutboxBar';
import { DailyJobLimitNotice } from '@jobs/shell/components/DailyJobLimitNotice';
import { GuestSaveFailureNotice } from '@jobs/shell/components/GuestSaveFailureNotice';
import { useUploadDeviceNotes } from '@jobs/shell/deviceNotes/useSyncedNotes';
import { JobsAreaTabs } from '@jobs/shell/nav/JobsAreaTabs';
import { jobsPageTitle, jobsRouteHasTour, resolveJobsRoute } from '@jobs/shell/nav/jobsNav';
import '@jobs/shell/studio/studio.css';
import { JobsPageFallback } from './JobsPageFallback';
import { useJobsDensity } from './useJobsDensity';

export { JobsPageFallback };

function JobsAccessDenied() {
  return (
    <div className="grid flex-1 place-items-center p-6">
      <div role="status">
        <JobsEmptyState
          art="lock"
          headingLevel="h1"
          title="Jobs is not open to your account yet"
          hint="Jobs is in an admin preview. It will appear here as soon as it opens to members."
        />
      </div>
    </div>
  );
}

/**
 * Every Jobs page: the header tools (credits, notifications and one menu), the
 * open area's pages as a row of tabs, then page · dock. No footer: the page
 * runs to the bottom edge.
 * The unified rail lists the areas. A page without a host (tests, embeds)
 * gets the full Jobs bar with every page in its menus, and no tab row.
 */
export function JobsLayout() {
  return (
    <PrivateRemindersProvider>
      <JobsLayoutContent />
    </PrivateRemindersProvider>
  );
}

function JobsLayoutContent() {
  const runtime = useAppRuntime();
  const auth = useAuth();
  const { userId, identityEpoch } = auth;
  const authScopeInput = useMemo(
    () => ({
      configured: auth.configured,
      loading: auth.loading,
      authUnavailable: auth.authUnavailable,
      userId: auth.userId,
      isAnonymous: auth.isAnonymous,
      impersonating: auth.impersonating,
    }),
    [
      auth.configured,
      auth.loading,
      auth.authUnavailable,
      auth.userId,
      auth.isAnonymous,
      auth.impersonating,
    ],
  );
  // Set the active account scope during render, before any page under it reads a preference.
  const accountScope = setJobsAccountScope(authScopeInput, runtime);
  useUploadDeviceNotes();
  const density = useJobsDensity();
  const { prefs } = useJobsUiPrefs();
  const { pathname } = useLocation();
  const accessDenied = useJobsAccessDenied();
  const actionsInHeader = useAppHeaderActionsAvailable();
  const signedIn = Boolean(auth.configured && !auth.loading && userId && !auth.isAnonymous);
  const jobsRoute = resolveJobsRoute(pathname);
  const { hue } = jobsRoute;
  const tourable = !accessDenied && jobsRouteHasTour(jobsRoute);
  // Board preferences are a Learn preference; carry them on the account here too.
  useJobSearchPrefsSync();
  useDocumentTitle(pageTitle(jobsPageTitle(pathname)));
  // Links and Back/Forward ask before a view unmounts unsaved edits.
  useUnsavedNavigationGuard();

  // A refusal belongs to the account that received it.
  useEffect(
    () => () => {
      clearJobsAccessDenied(runtime);
      clearDailyJobLimit(runtime);
    },
    [runtime, userId],
  );

  return (
    <JobsStudioProvider>
      <div
        key={`${identityEpoch}:${userId ?? 'guest'}:${accountScope}`}
        data-density={density}
        data-jobs-ui-density={prefs.density}
        data-hue={hue}
        className="jobs-app flex min-h-0 flex-1 flex-col bg-studio text-foreground"
      >
        {actionsInHeader ? (
          <>
            <AppHeaderContextPortal>
              <nav aria-label="Breadcrumb" className="app-header__crumbs">
                <Link to="/jobs" className="app-header__crumb">
                  Linear Jobs
                </Link>
                {jobsRoute.workspace?.label ? (
                  <>
                    <span className="studio-path-divider" aria-hidden="true" />
                    <span className="app-header__location" aria-current="page">
                      {jobsRoute.workspace.label}
                    </span>
                  </>
                ) : null}
              </nav>
            </AppHeaderContextPortal>
            <AppHeaderActions>
              {/* Jobs styles are scoped to .jobs-app; the portal leaves its subtree. */}
              <div
                data-density={density}
                data-jobs-ui-density={prefs.density}
                data-hue={hue}
                data-header-icon-action=""
                className="jobs-app flex min-w-0 items-center gap-1"
              >
                <JobsHeaderTools signedIn={signedIn} hideBell />
              </div>
            </AppHeaderActions>
          </>
        ) : (
          <JobsTopBar placement="page" />
        )}
        {actionsInHeader && !accessDenied ? (
          <div {...(tourable ? tourAnchor(TOUR_ANCHORS.jobsNav) : {})}>
            <JobsAreaTabs />
          </div>
        ) : null}
        <GuestSaveFailureNotice />
        <DailyJobLimitNotice />
        <div className="jobs-studio-shell">
          <div className="jobs-studio-canvas">
            {accessDenied ? (
              <JobsAccessDenied />
            ) : (
              <ErrorBoundary label="jobs" resetKey={pathname}>
                <Suspense fallback={<JobsPageFallback />}>
                  <Outlet />
                </Suspense>
              </ErrorBoundary>
            )}
          </div>
          <JobsRightRail />
        </div>
        <JobsStudioBar />
        {actionsInHeader ? null : <JobsNavDrawer />}
        <RolesDialogHost />
        <MailOutboxBar />
      </div>
    </JobsStudioProvider>
  );
}
