import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { ChevronDown, Ellipsis, PanelsTopLeft } from 'lucide-react';
import { useMediaQuery } from '@/lib/utils/useMediaQuery';
import { cn } from '@/lib/utils/cn';
import { useNavigationFocusHandoff } from '@/lib/chrome/useNavigationFocusHandoff';
import { TOUR_ANCHORS, tourAnchor } from '@/surfaces/learning/learn/tour';
import { useScrollRow } from '@jobs/lib/dom/useScrollRow';
import { useJobsAccessDenied } from '@jobs/platform/api/jobsAccessSignal';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { MenuItem, MenuLabel } from '@jobs/shell/hub/shared/JobsCondense';
import { useJobsRailToolsMode } from '@jobs/shell/layout/useJobsRailToolsMode';
import {
  isNavActive,
  resolveJobsRoute,
  shortLabel,
  workspaceHref,
  type JobsNavPage,
  type JobsWorkspace,
} from '@jobs/shell/nav/jobsNav';
import { JobsNavLink } from '@jobs/shell/nav/JobsNavLink';
import {
  useJobsSignedIn,
  useJobsWorkspaces,
  useNavBadges,
  workspaceBadge,
  type NavBadge,
} from '@jobs/shell/nav/useJobsNav';
import { RoleSwitcher } from '@jobs/shell/roles/RoleSwitcher';
import { JobsHeaderTools } from './JobsHeaderTools';
import { useJobsStudio } from './JobsStudioContext';

function HeaderTools({ children, signedIn }: { children: ReactNode; signedIn: boolean }) {
  const narrow = useMediaQuery('(max-width: 559px)');
  const disclosure = useRef<HTMLDetailsElement>(null);
  const { pathname } = useLocation();
  const compact = narrow && signedIn;

  useEffect(() => {
    const menu = disclosure.current;
    if (!menu) return;
    menu.open = false;
    const closeOutside = (event: Event) => {
      const target = event.target;
      if (target instanceof Element && !menu.contains(target) && !target.closest('[role="dialog"]')) {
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
        <Ellipsis className="jobs-nav-icon" aria-hidden />
      </summary>
      {tools}
    </details>
  );
}

const DRAWER_TRIGGER = 'button[aria-controls="jobs-navigation"]';
const NAVIGATION = `${DRAWER_TRIGGER}, #jobs-navigation, .jobs-topbar-nav`;
// Where focus goes when the control holding it vanishes as the mode flips:
// beside the rail to the open page's tab, otherwise to ≡ or the switcher.
const TOOLS_FOCUS = [
  '.jobs-topbar-pages a[aria-current]',
  '.jobs-topbar-pages a',
  '.jobs-topbar-row button',
];
const FULL_FOCUS = [DRAWER_TRIGGER, '.jobs-topbar-spaces a[aria-current]', '.jobs-topbar-spaces a'];

const NAV_KEYS = new Set(['ArrowRight', 'ArrowLeft', 'Home', 'End']);

/** ←/→ walk a nav's visible links (wrapping), Home/End jump to the ends. */
function walkNavLinks(event: KeyboardEvent<HTMLElement>) {
  if (!NAV_KEYS.has(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
  const all = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('a[href]'));
  const shown = all.filter((el) => el.getClientRects().length > 0);
  const links = shown.length > 0 ? shown : all;
  const index = links.indexOf(document.activeElement as HTMLElement);
  if (index === -1) return;
  event.preventDefault();
  const step = event.key === 'ArrowRight' ? 1 : -1;
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? links.length - 1
        : (index + step + links.length) % links.length;
  links[next]?.focus();
}

/** The workspaces, one button each; the open one wears its name, Hiring sits apart. */
function WorkspaceSwitcher({
  workspaces,
  current,
  badgeFor,
  signedIn,
}: {
  workspaces: readonly JobsWorkspace[];
  current: JobsWorkspace | null;
  badgeFor: (page: JobsNavPage) => NavBadge | null;
  signedIn: boolean;
}) {
  return (
    <nav aria-label="Jobs" className="jobs-topbar-nav jobs-topbar-spaces" onKeyDown={walkNavLinks}>
      {workspaces.map((workspace) => (
        <JobsNavLink
          key={workspace.id}
          to={workspaceHref(workspace, signedIn)}
          icon={workspace.icon}
          label={workspace.label}
          active={workspace.id === current?.id}
          current="true"
          badge={workspaceBadge(workspace, badgeFor)}
          requiresAuth={workspace.pages.every((page) => page.requiresAuth)}
          signedIn={signedIn}
          hue={workspace.hue}
          className={cn(
            'jobs-topbar-btn jobs-topbar-space',
            workspace.secondary && 'jobs-topbar-space--secondary',
          )}
        />
      ))}
    </nav>
  );
}

/** A page with siblings or deeper destinations: its link, then their disclosure. */
function SplitPage({
  page,
  signedIn,
  badge,
}: {
  page: JobsNavPage;
  signedIn: boolean;
  badge: NavBadge | null;
}) {
  const { pathname } = useLocation();
  const active = isNavActive(page, pathname);
  const { leaf } = resolveJobsRoute(pathname);
  const currentHref = leaf && ('to' in leaf ? leaf.to : leaf.path);
  const destinations = [...(page.children ?? []), ...(page.subroutes ?? [])];
  return (
    <span className={cn('jobs-topbar-split', active && 'is-current')}>
      <JobsNavLink
        to={page.to}
        icon={page.icon}
        label={shortLabel(page)}
        subtitle={page.subtitle}
        active={active}
        current={currentHref && currentHref !== page.to ? 'location' : 'page'}
        badge={badge}
        requiresAuth={page.requiresAuth}
        signedIn={signedIn}
        className="jobs-topbar-btn"
      />
      <FilterDropdown
        label={`${page.label} pages`}
        align="start"
        width={260}
        keepMounted
        className="jobs-topbar-split__more"
      >
        {(close) => (
          <div className="flex flex-col gap-px p-1.5">
            <MenuLabel>{page.label}</MenuLabel>
            {destinations.map((destination) => {
              const href = 'to' in destination ? destination.to : destination.path;
              return (
                <MenuItem
                  key={href}
                  icon={destination.icon}
                  label={destination.label}
                  hint={'subtitle' in destination ? destination.subtitle : undefined}
                  to={href}
                  current={active && href === currentHref}
                  close={close}
                />
              );
            })}
          </div>
        )}
      </FilterDropdown>
    </span>
  );
}

/**
 * The open workspace's pages as tabs — or, for a single-page workspace or a
 * utility page, just where you are.
 */
function WorkspacePages({
  workspace,
  signedIn,
  badgeFor,
}: {
  workspace: JobsWorkspace | null;
  signedIn: boolean;
  badgeFor: (page: JobsNavPage) => NavBadge | null;
}) {
  const { pathname } = useLocation();
  const navRef = useRef<HTMLElement>(null);
  useScrollRow(navRef, {
    selector: '.jobs-topbar-split.is-current, [aria-current]',
    key: pathname,
  });
  if (!workspace || workspace.pages.length < 2) {
    const { page, icon: Icon } = resolveJobsRoute(pathname);
    if (!page) return null;
    return (
      <span className="jobs-topbar-crumb" aria-hidden>
        <Icon className="jobs-nav-icon" />
        <span className="jobs-nav-label">{page.label}</span>
      </span>
    );
  }
  return (
    <nav
      ref={navRef}
      aria-label={workspace.label}
      className="jobs-topbar-nav jobs-topbar-pages"
      onKeyDown={walkNavLinks}
    >
      {workspace.pages.map((page) =>
        page.children?.length || page.subroutes?.length ? (
          <SplitPage key={page.id} page={page} signedIn={signedIn} badge={badgeFor(page)} />
        ) : (
          <JobsNavLink
            key={page.id}
            to={page.to}
            icon={page.icon}
            label={shortLabel(page)}
            subtitle={page.subtitle}
            active={isNavActive(page, pathname)}
            badge={badgeFor(page)}
            requiresAuth={page.requiresAuth}
            signedIn={signedIn}
            className="jobs-topbar-btn"
          />
        ),
      )}
    </nav>
  );
}

/**
 * The Jobs header, the only Jobs chrome above the page. It follows you: the
 * workspace switcher (Home · Discover · Pipeline · Apply Kit | Hiring), the
 * open workspace's pages, then the role search and the tools.
 *
 * Under Learn's header it is the module's sub-bar; standalone (tests, embeds)
 * it is its own row. Beside the unified rail, which already lists the
 * workspaces, it drops the switcher and the ≡ drawer (tools mode). As the bar
 * narrows labels fold to icons; on a phone the switcher moves into the drawer.
 */
export function JobsTopBar({ placement }: { placement: 'header' | 'page' }) {
  const { pathname } = useLocation();
  const { mobileNavOpen, setMobileNavOpen } = useJobsStudio();
  const workspaces = useJobsWorkspaces();
  const badgeFor = useNavBadges();
  const accessDenied = useJobsAccessDenied();
  const signedIn = useJobsSignedIn();
  const toolsMode = useJobsRailToolsMode(placement, signedIn);
  useNavigationFocusHandoff(NAVIGATION, toolsMode ? TOOLS_FOCUS : FULL_FOCUS);

  const { workspace: routeWorkspace, page, leaf, icon: PageIcon } = resolveJobsRoute(pathname);
  const pageLabel = leaf?.label ?? page?.label ?? 'Jobs';
  const current = workspaces.find((workspace) => workspace.id === routeWorkspace?.id) ?? null;

  // The ≡ drawer has no opener beside the rail; one left open at phone width shuts.
  useEffect(() => {
    if (toolsMode) setMobileNavOpen(false);
  }, [toolsMode, setMobileNavOpen]);

  return (
    <div
      className={cn('jobs-topbar', placement === 'header' && 'jobs-topbar--header')}
      data-mode={toolsMode ? 'tools' : 'full'}
    >
      <div className="jobs-topbar-row" {...(accessDenied ? {} : tourAnchor(TOUR_ANCHORS.jobsNav))}>
        {toolsMode ? null : (
          <>
            <button
              type="button"
              onClick={(event) => {
                event.currentTarget.focus({ preventScroll: true });
                setMobileNavOpen(true);
              }}
              aria-label="Open Jobs navigation"
              aria-expanded={mobileNavOpen}
              aria-haspopup="dialog"
              aria-controls="jobs-navigation"
              title={`${pageLabel} · All Jobs pages`}
              className="jobs-topbar-btn jobs-topbar-btn--drawer"
            >
              <PanelsTopLeft className="jobs-nav-icon jobs-topbar-drawer-icon" aria-hidden />
              <PageIcon className="jobs-nav-icon jobs-topbar-page-icon" aria-hidden />
              <span className="jobs-nav-label">{pageLabel}</span>
              <ChevronDown className="size-3.5 shrink-0" aria-hidden />
            </button>
            <WorkspaceSwitcher
              workspaces={workspaces}
              current={current}
              badgeFor={badgeFor}
              signedIn={signedIn}
            />
            <span className="jobs-topbar-sep" aria-hidden />
          </>
        )}

        <WorkspacePages workspace={current} signedIn={signedIn} badgeFor={badgeFor} />

        <span className="jobs-topbar-spacer" />

        <HeaderTools signedIn={signedIn}>
          {signedIn && !accessDenied ? (
            <span className="jobs-topbar-role">
              <RoleSwitcher quiet />
            </span>
          ) : null}
          <JobsHeaderTools signedIn={signedIn} />
        </HeaderTools>
      </div>
    </div>
  );
}
