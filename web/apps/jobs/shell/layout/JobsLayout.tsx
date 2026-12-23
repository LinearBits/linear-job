import { RolesDialogHost } from '@jobs/shell/roles/rolesDialogStore';
import { Suspense, useEffect, useMemo } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { pageTitle, useDocumentTitle, useJobSearchPrefsSync } from '@/shell/jobsHostSeam';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useAuth } from '@/platform/session/authContext';
import { ErrorBoundary } from '@/shell/ErrorBoundary';
import { AppHeaderActions, useAppHeaderActionsAvailable } from '@/shell/AppHeaderContext';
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
import { RoleSwitcher } from '@jobs/shell/roles/RoleSwitcher';
import { PrivateRemindersProvider } from '@jobs/shell/privateWorkspace/PrivateReminders';
import { MailOutboxBar } from '@jobs/shell/pipeline/inbox/MailOutboxBar';
import { DailyJobLimitNotice } from '@jobs/shell/components/DailyJobLimitNotice';
import { GuestSaveFailureNotice } from '@jobs/shell/components/GuestSaveFailureNotice';
import { useUploadDeviceNotes } from '@jobs/shell/deviceNotes/useSyncedNotes';
import { jobsPageTitle, resolveJobsRoute } from '@jobs/shell/nav/jobsNav';
import '@jobs/shell/studio/studio.css';
import { JobsPageFallback } from './JobsPageFallback';
import { useJobsDensity } from './useJobsDensity';
import { useJobsRailToolsMode } from './useJobsRailToolsMode';

export { JobsPageFallback };

function JobsAccessDenied() {
  return (
    <div className="grid flex-1 place-items-center p-6">
      <div role="status">
        <h1 className="sr-only">Jobs is not open to your account yet</h1>
        <JobsEmptyState
          art="lock"
          title="Jobs is not open to your account yet"
          hint="Jobs is in an admin preview. It will appear here as soon as it opens to members."
        />
      </div>
    </div>
  );
}

/**
 * Every Jobs page: the header nav (every page incl. Pipeline ▾ and Writing
 * Kit ▾, the role search, then jump, credits, notifications and the workspace
 * menu), then page · dock. No footer: the page runs to the bottom edge. The
 * page's own command row comes straight under the header: no strip of chrome
 * between them.
 * The nav rides between the logo and the profile, collapsing into the Jobs
 * drawer on phones. Without a host (tests, embeds) it stands above the page.
 * The unified rail lists the workspaces for members on large screens.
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
  const railTools = useJobsRailToolsMode(actionsInHeader ? 'header' : 'page', signedIn);
  const { hue } = resolveJobsRoute(pathname);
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
          <AppHeaderActions>
            {/* Jobs styles are scoped to .jobs-app; the portal leaves its subtree. */}
            <div
              data-density={density}
              data-jobs-ui-density={prefs.density}
              data-hue={hue}
              className="jobs-app flex min-w-0 items-center gap-1"
            >
              {signedIn && !accessDenied ? (
                <RoleSwitcher className="jobs-topbar-role" quiet />
              ) : null}
              <JobsHeaderTools signedIn={signedIn} />
            </div>
          </AppHeaderActions>
        ) : (
          <JobsTopBar placement="page" />
        )}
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
        {railTools ? null : <JobsNavDrawer />}
        <RolesDialogHost />
        <MailOutboxBar />
      </div>
    </JobsStudioProvider>
  );
}
