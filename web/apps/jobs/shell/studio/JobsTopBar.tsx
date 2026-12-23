import { useEffect, useRef, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { ChevronDownIcon, EllipsisIcon, PanelsTopLeftIcon } from 'lucide-react';
import { useMediaQuery } from '@/lib/utils/useMediaQuery';
import { cn } from '@/lib/utils/cn';
import { useNavigationFocusHandoff } from '@/lib/chrome/useNavigationFocusHandoff';
import { TOUR_ANCHORS, tourAnchor } from '@/surfaces/learning/learn/tour';
import { useJobsAccessDenied } from '@jobs/platform/api/jobsAccessSignal';
import { useJobsRailToolsMode } from '@jobs/shell/layout/useJobsRailToolsMode';
import { resolveJobsRoute, shortLabel } from '@jobs/shell/nav/jobsNav';
import { useJobsSignedIn, useJobsWorkspaces } from '@jobs/shell/nav/useJobsNav';
import { RoleSwitcher } from '@jobs/shell/roles/RoleSwitcher';
import { JobsWorkspaceNav } from './JobsWorkspaceNav';
import { JobsHeaderTools } from './JobsHeaderTools';
import { useJobsStudio } from './JobsStudioContext';

function HeaderTools({ children, signedIn }: { children: ReactNode; signedIn: boolean }) {
  // Small tablets can show both the host rail and the full account controls.
  // Leave room for the workspace menus even while that rail is expanding.
  const narrow = useMediaQuery('(max-width: 919px)');
  const disclosure = useRef<HTMLDetailsElement>(null);
  const { pathname } = useLocation();
  const compact = narrow && signedIn;

  useEffect(() => {
    const menu = disclosure.current;
    if (!menu) return;
    menu.open = false;
    const closeOutside = (event: Event) => {
      const target = event.target;
      if (
        target instanceof Element &&
        !menu.contains(target) &&
        !target.closest('[role="dialog"]')
      ) {
        menu.open = false;
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('focusin', closeOutside);
    };
  }, [compact, pathname]);

  const tools = <div className="jobs-topbar-tools">{children}</div>;
  if (!compact) return tools;
  return (
    <details
      ref={disclosure}
      className="jobs-topbar-overflow"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.currentTarget.open = false;
        event.currentTarget.querySelector('summary')?.focus();
      }}
    >
      <summary className="jobs-topbar-btn jobs-topbar-btn--icon" aria-label="Jobs tools">
        <EllipsisIcon className="jobs-nav-icon" aria-hidden />
      </summary>
      {tools}
    </details>
  );
}

const DRAWER_TRIGGER = 'button[aria-controls="jobs-navigation"]';
const NAVIGATION = `${DRAWER_TRIGGER}, #jobs-navigation, .jobs-topbar-nav`;
// If the drawer disappears beside the unified rail, return focus to the active control.
const TOOLS_FOCUS = [
  '.jobs-topbar-nav [aria-current]',
  '.jobs-topbar-nav a',
  '.jobs-topbar-row button',
];
const FULL_FOCUS = [DRAWER_TRIGGER, ...TOOLS_FOCUS];

/** The Jobs header shares the host's toolbar or stands above the page in an embed. */
export function JobsTopBar({ placement }: { placement: 'header' | 'page' }) {
  const { pathname } = useLocation();
  const { mobileNavOpen, setMobileNavOpen } = useJobsStudio();
  const workspaces = useJobsWorkspaces();
  const accessDenied = useJobsAccessDenied();
  const signedIn = useJobsSignedIn();
  const toolsMode = useJobsRailToolsMode(placement, signedIn);
  useNavigationFocusHandoff(NAVIGATION, toolsMode ? TOOLS_FOCUS : FULL_FOCUS);

  const route = resolveJobsRoute(pathname);
  const { workspace, page, leaf, icon: PageIcon } = route;
  const pageLabel = leaf?.label ?? (page ? shortLabel(page) : 'Jobs');
  // The ≡ drawer has no opener beside the rail; one left open at phone width shuts.
  useEffect(() => {
    if (toolsMode) setMobileNavOpen(false);
  }, [toolsMode, setMobileNavOpen]);

  return (
    <div
      className={cn('jobs-topbar', placement === 'header' && 'jobs-topbar--header')}
      data-mode={toolsMode ? 'tools' : 'full'}
      data-member={signedIn || undefined}
      data-workspace={workspace?.id}
    >
      <div className="jobs-topbar-row" {...(accessDenied ? {} : tourAnchor(TOUR_ANCHORS.jobsNav))}>
        <div className="jobs-topbar-main">
          {toolsMode ? null : (
            <button
              tabIndex={0}
              type="button"
              onClick={(event) => {
                event.currentTarget.focus({ preventScroll: true });
                setMobileNavOpen(true);
              }}
              aria-label="Open Jobs navigation"
              aria-description={pageLabel}
              aria-expanded={mobileNavOpen}
              aria-haspopup="dialog"
              aria-controls="jobs-navigation"
              title={`${pageLabel} · All Jobs pages`}
              className="jobs-topbar-btn jobs-topbar-btn--drawer"
            >
              <PanelsTopLeftIcon className="jobs-nav-icon jobs-topbar-drawer-icon" aria-hidden />
              <PageIcon className="jobs-nav-icon jobs-topbar-page-icon" aria-hidden />
              <span className="jobs-nav-label">{pageLabel}</span>
              <span className="jobs-topbar-drawer-group">
                {workspace?.id === 'home' ? pageLabel : workspace ? shortLabel(workspace) : 'Jobs'}
              </span>
              <ChevronDownIcon className="size-3.5 shrink-0" aria-hidden />
            </button>
          )}

          <JobsWorkspaceNav workspaces={workspaces} route={route} signedIn={signedIn} />
          {!workspace && page ? (
            <span className="jobs-topbar-crumb" aria-hidden>
              <PageIcon className="jobs-nav-icon" />
              <span className="jobs-nav-label">{page.label}</span>
            </span>
          ) : null}
        </div>

        <HeaderTools signedIn={signedIn}>
          {signedIn && !accessDenied ? <RoleSwitcher className="jobs-topbar-role" quiet /> : null}
          <JobsHeaderTools signedIn={signedIn} />
        </HeaderTools>
      </div>
    </div>
  );
}
