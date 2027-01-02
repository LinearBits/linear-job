import { RolesDialogHost } from '@jobs/shell/roles/rolesDialogStore';
import { JobsToolsHost } from '@jobs/shell/tools/jobsToolsStore';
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
import { BriefcaseIcon, InboxIcon, KeyboardIcon, LayersIcon } from 'lucide-react';
import { useActiveRole } from '@jobs/shell/roles/activeRole';
import { openRolesDialog } from '@jobs/shell/roles/rolesDialogStore';
import {
  AppHeaderActions,
  AppHeaderContextPortal,
  SidebarPulsePortal,
  useAppHeaderActionsAvailable,
} from '@/shell/AppHeaderContext';
import { useActiveApplicationsCount, useInboxUnread } from '@jobs/shell/pipeline';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { useUnsavedNavigationGuard } from '@jobs/hooks/useUnsavedEdits';
import { setJobsAccountScope } from '@jobs/store/jobsAccountScope';
import { clearDailyJobLimit } from '@jobs/platform/api/dailyJobLimitSignal';
import {
  clearJobsAccessDenied,
  useJobsAccessDenialReason,
  type JobsAccessDenialReason,
} from '@jobs/platform/api/jobsAccessSignal';
import { JOBS_PATHS } from '@jobs/jobsPaths';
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
import { JobsOverlayProvider } from '@jobs/design/components/JobsOverlayContext';
import { JobsAreaTabs } from '@jobs/shell/nav/JobsAreaTabs';
import { jobsPageTitle, jobsRouteHasTour, resolveJobsRoute } from '@jobs/shell/nav/jobsNav';
import '@jobs/shell/studio/studio.css';
import { JobsPageFallback } from './JobsPageFallback';
import { useJobsDensity } from './useJobsDensity';

export { JobsPageFallback };

function JobsAccessDenied({
  reason,
  onRecheckVerification,
}: {
  reason: Exclude<JobsAccessDenialReason, 'none'>;
  onRecheckVerification?: (() => void) | undefined;
}) {
  if (reason === 'unverified') {
    return (
      <div className="grid flex-1 place-items-center p-6">
        <div role="status">
          <JobsEmptyState
            art="lock"
            headingLevel="h1"
            title="Confirm your email to open Linear Jobs"
            hint="We sent an activation link to your email address. Open it, then continue — use the banner above if you need a new link."
            actions={
              onRecheckVerification ? (
                <button
                  type="button"
                  tabIndex={0}
                  onClick={onRecheckVerification}
                  className="jobs-btn-hue"
                >
                  I’ve confirmed my email
                </button>
              ) : undefined
            }
          />
        </div>
      </div>
    );
  }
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

function JobsRailPulse() {
  const activeApps = useActiveApplicationsCount() ?? 0;
  const unreadInbox = useInboxUnread();
  const activeRole = useActiveRole();
  const triggerJump = () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
  };

  return (
    <div className="flex flex-col gap-1.5 text-xs">
      <button
        type="button"
        tabIndex={0}
        onClick={() => openRolesDialog(false)}
        aria-label={`Active role search: ${activeRole?.name ?? 'Main search'}`}
        title="Switch role search"
        className="flex min-h-7 w-full items-center gap-1.5 rounded-[var(--radius)] border border-border-muted bg-surface-100 px-2 py-1 text-start font-medium text-foreground-light transition-colors hover:border-border-control-hover hover:bg-surface-200 hover:text-ink pointer-coarse:min-h-11"
      >
        <LayersIcon aria-hidden="true" className="size-3 shrink-0 text-accent" />
        <span className="min-w-0 flex-1 truncate">{activeRole?.name ?? 'Main search'}</span>
      </button>
      <div className="grid grid-cols-2 gap-1.5">
        <Link
          to="/jobs/pipeline"
          aria-label={`${activeApps} active ${activeApps === 1 ? 'application' : 'applications'}`}
          className="flex min-w-0 flex-col gap-0.5 rounded-[var(--radius)] border border-border-muted bg-surface-100 px-2 py-1.5 no-underline transition-colors hover:border-border-control-hover hover:bg-surface-200 pointer-coarse:min-h-11"
        >
          <span className="flex items-center gap-1 text-ink3">
            <BriefcaseIcon aria-hidden="true" className="size-3 shrink-0" />
            <span className="truncate">Active</span>
          </span>
          <span className="text-sm font-semibold tabular-nums text-ink">{activeApps}</span>
        </Link>
        <Link
          to={JOBS_PATHS.inbox}
          aria-label={`${unreadInbox} unread inbox ${unreadInbox === 1 ? 'message' : 'messages'}`}
          className="flex min-w-0 flex-col gap-0.5 rounded-[var(--radius)] border border-border-muted bg-surface-100 px-2 py-1.5 no-underline transition-colors hover:border-border-control-hover hover:bg-surface-200 pointer-coarse:min-h-11"
        >
          <span className="flex items-center gap-1 text-ink3">
            <InboxIcon aria-hidden="true" className="size-3 shrink-0" />
            <span className="truncate">Inbox</span>
          </span>
          <span className="text-sm font-semibold tabular-nums text-ink">{unreadInbox}</span>
        </Link>
      </div>
      <div className="flex items-center justify-between gap-2 text-ink3 pointer-coarse:hidden">
        <span className="truncate">Quick jump</span>
        <button
          type="button"
          tabIndex={0}
          onClick={triggerJump}
          aria-label="Open keyboard jump hints"
          title="Press g to jump between areas"
          className="inline-flex shrink-0 items-center gap-1 rounded-[var(--radius)] border border-border-muted bg-surface-100 px-1.5 py-0.5 text-xs font-medium text-foreground-light transition-colors hover:border-border-control-hover hover:bg-surface-200 hover:text-ink"
        >
          <KeyboardIcon aria-hidden="true" className="size-3 shrink-0" />
          <kbd className="font-mono text-xs leading-none">g</kbd>
        </button>
      </div>
    </div>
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
  const denialReason = useJobsAccessDenialReason();
  const accessDenied = denialReason !== 'none';
  const emailVerified = Boolean(auth.profile?.email_verified_at);
  useEffect(() => {
    if (denialReason === 'unverified' && emailVerified) {
      clearJobsAccessDenied(runtime);
    }
  }, [denialReason, emailVerified, runtime]);
  const recheckVerification = () => {
    if (typeof auth.refreshProfile === 'function') {
      void Promise.resolve(auth.refreshProfile()).then(() => {
        clearJobsAccessDenied(runtime);
      });
    } else {
      clearJobsAccessDenied(runtime);
    }
  };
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
    <JobsOverlayProvider hue={hue} density={density} uiDensity={prefs.density}>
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
                  {jobsRoute.workspace?.label || jobsRoute.page?.label ? (
                    <>
                      <span className="studio-path-divider" aria-hidden="true" />
                      <span className="app-header__location" aria-current="page">
                        {jobsRoute.workspace?.label ?? jobsRoute.page?.label}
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
              {signedIn ? (
                <SidebarPulsePortal>
                  <JobsRailPulse />
                </SidebarPulsePortal>
              ) : null}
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
              {denialReason !== 'none' ? (
                <JobsAccessDenied
                  reason={denialReason}
                  onRecheckVerification={
                    denialReason === 'unverified' ? recheckVerification : undefined
                  }
                />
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
          <JobsToolsHost />
          <MailOutboxBar />
        </div>
      </JobsStudioProvider>
    </JobsOverlayProvider>
  );
}
