import { Fragment, useEffect, useMemo, type KeyboardEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeftRight, ChevronDown, Lock, Menu } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useNavigationFocusHandoff } from '@/lib/chrome/useNavigationFocusHandoff';
import { useAuthOptional } from '@/platform/session/authContext';
import { TOUR_ANCHORS, tourAnchor } from '@/surfaces/learning/learn/tour';
import { guardUnsavedLinkClick } from '@jobs/hooks/useUnsavedEdits';
import { useJobsAccessDenied } from '@jobs/platform/api/jobsAccessSignal';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { MenuItem, MenuLabel } from '@jobs/shell/hub/shared/JobsCondense';
import { jobsWorkspaceTabs } from '@jobs/shell/layout/jobsWorkspaceTabs';
import { useJobsRailToolsMode } from '@jobs/shell/layout/useJobsRailToolsMode';
import { useActiveApplicationsCount, useInboxUnread } from '@jobs/shell/pipeline';
import { RoleSwitcher } from '@jobs/shell/roles/RoleSwitcher';
import { JobsHeaderTools } from './JobsHeaderTools';
import { useJobsStudio } from './JobsStudioContext';
import {
  isStudioItemActive,
  STUDIO_EMPLOYER_ITEM,
  STUDIO_NAV_GROUPS,
  type StudioMenuPage,
  type StudioNavItem,
  useStudioItemVisible,
  visibleStudioGroups,
  WRITING_KIT_PAGES,
} from './studioNav';

const JOBS_DRAWER_TRIGGER = 'button[aria-controls="jobs-navigation"]';
const JOBS_NAVIGATION = `${JOBS_DRAWER_TRIGGER}, #jobs-navigation, .jobs-topbar-nav`;
const JOBS_DRAWER_TARGETS = [JOBS_DRAWER_TRIGGER];
const JOBS_TAB_TARGETS = [
  '.jobs-topbar-nav a[aria-current="page"]',
  '.jobs-topbar-nav a',
  '.jobs-topbar-row button',
];

/**
 * The header's pages, in their groups (Home · Discover · Pipeline · Apply),
 * without the pages of switched-off modules.
 */
function useHeaderGroups() {
  const visible = useStudioItemVisible();
  return useMemo(() => {
    const header = visibleStudioGroups(
      STUDIO_NAV_GROUPS,
      (item) => item.place === 'header' && visible(item),
    );
    return {
      publicGroups: header.filter((group) => group.id === 'command' || group.id === 'discover'),
      workspaceGroups: header.filter((group) => group.id === 'pipeline' || group.id === 'apply'),
      hiring: visible(STUDIO_EMPLOYER_ITEM),
    };
  }, [visible]);
}

const PIPELINE_ITEMS = STUDIO_NAV_GROUPS.find((group) => group.id === 'pipeline')?.items ?? [];

/**
 * The pages a header button folds under its ▾: Pipeline holds the pipeline
 * pages without a button of their own (Work Search, Network); Writing Kit
 * holds its four pages.
 */
function useMenuPages(): (item: StudioNavItem) => readonly StudioMenuPage[] | null {
  const visible = useStudioItemVisible();
  return useMemo(() => {
    const pipeline = PIPELINE_ITEMS.filter((page) => page.place === 'menu' && visible(page));
    return (item: StudioNavItem) => {
      if (item.id === 'tracker') {
        return pipeline.length > 0 ? [item, ...pipeline] : null;
      }
      if (item.id === 'writing-kit') return WRITING_KIT_PAGES;
      return null;
    };
  }, [visible]);
}

/** A header button with a ▾ beside it listing the pages it leads. */
function SplitLink({
  item,
  pages,
  badge,
  signedIn,
}: {
  item: StudioNavItem;
  pages: readonly StudioMenuPage[];
  badge?: { count: number; label: string; quiet?: boolean } | null;
  signedIn: boolean;
}) {
  const { pathname } = useLocation();
  const current = pages.some((page) => pathname === page.to || pathname.startsWith(`${page.to}/`));
  const label = item.shortLabel ?? item.label;
  return (
    <span
      data-hue={item.hue}
      data-phone={item.phone ? '' : undefined}
      className={cn('jobs-topbar-split', current && 'is-current')}
    >
      <TopLink item={item} signedIn={signedIn} badge={badge ?? null} />
      <FilterDropdown
        label={`${label} pages`}
        icon={ChevronDown}
        align="start"
        width={280}
        className="jobs-more--icon jobs-topbar-split__more"
      >
        {(close) => (
          <div className="flex flex-col gap-px p-1.5">
            <MenuLabel>{label}</MenuLabel>
            {pages.map((page) => (
              <MenuItem
                key={page.id}
                icon={page.icon}
                label={page.label}
                hint={page.subtitle}
                to={page.to}
                current={pathname === page.to || pathname.startsWith(`${page.to}/`)}
                close={close}
              />
            ))}
          </div>
        )}
      </FilterDropdown>
    </span>
  );
}

function TopLink({
  item,
  badge,
  trail,
  title,
  label,
  signedIn = true,
}: {
  item: StudioNavItem;
  badge?: { count: number; label: string; quiet?: boolean } | null;
  trail?: boolean;
  title?: string;
  label?: string | undefined;
  signedIn?: boolean;
}) {
  const { pathname } = useLocation();
  const active = isStudioItemActive(item, pathname);
  const Icon = item.icon;
  const needsAuth = Boolean(item.requiresAuth);
  const isLocked = needsAuth && !signedIn;
  const defaultTitle = isLocked
    ? `${item.label} — ${item.subtitle} (Sign-in required)`
    : `${item.label} — ${item.subtitle}`;
  const resolvedTitle = title ? (isLocked ? `${title} (Sign-in required)` : title) : defaultTitle;

  return (
    <Link
      to={item.to}
      data-hue={item.hue}
      data-phone={item.phone ? '' : undefined}
      data-requires-auth={needsAuth ? 'true' : undefined}
      data-signed-in={signedIn ? 'true' : 'false'}
      title={resolvedTitle}
      aria-current={active ? 'page' : undefined}
      onClick={guardUnsavedLinkClick}
      className={cn(
        'jobs-topbar-btn',
        active && 'is-active',
        needsAuth && 'jobs-topbar-btn--auth',
        isLocked && 'jobs-topbar-btn--locked',
      )}
    >
      <Icon
        className="h-4 w-4 shrink-0 jobs-topbar-icon"
        strokeWidth={active ? 2.25 : 2}
        aria-hidden
      />
      <span className="jobs-topbar-label">{label ?? item.shortLabel ?? item.label}</span>
      {isLocked ? (
        <Lock className="jobs-topbar-lock-icon h-1.5 w-1.5 shrink-0" aria-hidden />
      ) : null}
      {badge ? (
        <span
          role="img"
          aria-label={badge.label}
          className={cn('jobs-tree-badge', !badge.quiet && 'jobs-tree-badge--hot')}
        >
          {badge.count > 99 ? '99+' : badge.count}
        </span>
      ) : null}
      {trail ? <ArrowLeftRight className="jobs-tree-trail" aria-hidden /> : null}
    </Link>
  );
}

const NAV_KEYS = new Set(['ArrowRight', 'ArrowLeft', 'Home', 'End']);

/**
 * ←/→ walk the header's page links (wrapping), Home/End jump to the ends; Tab
 * still moves through them one by one. Only links on screen count, so the
 * pages a phone moves into the drawer are skipped.
 */
function walkNavLinks(event: KeyboardEvent<HTMLElement>) {
  if (!NAV_KEYS.has(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
  const all = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('a[href]'));
  const anyRects = all.some((el) => el.getClientRects().length > 0);
  const links = anyRects ? all.filter((el) => el.getClientRects().length > 0) : all;
  const index = links.indexOf(document.activeElement as HTMLElement);
  if (index === -1 || links.length === 0) return;
  event.preventDefault();
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? links.length - 1
        : (index + (event.key === 'ArrowRight' ? 1 : -1) + links.length) % links.length;
  links[next]?.focus();
}

type NavBadge = { count: number; label: string; quiet?: boolean };

/** The count a page's button wears: unread inbox threads, active applications. */
function useNavBadges(): (item: StudioNavItem) => NavBadge | null {
  const unreadInbox = useInboxUnread();
  const activeApps = useActiveApplicationsCount() ?? 0;
  return (item) =>
    item.badgeKey === 'inboxUnread' && unreadInbox > 0
      ? { count: unreadInbox, label: `${unreadInbox} unread in your inbox` }
      : item.badgeKey === 'activeApplications' && activeApps > 0
        ? {
            count: activeApps,
            label: `${activeApps} active application${activeApps === 1 ? '' : 's'}`,
            quiet: true,
          }
        : null;
}

/**
 * Tools mode's nav: the open workspace's pages as tabs (Pipeline: Applications,
 * Inbox, Interviews, Work Search, Network; Apply Kit: AI Apply, Résumés,
 * Writing Kit ▾). The rail beside Jobs carries the workspaces themselves.
 */
function WorkspaceTabs({
  signedIn,
  badgeFor,
}: {
  signedIn: boolean;
  badgeFor: (item: StudioNavItem) => NavBadge | null;
}) {
  const { pathname } = useLocation();
  const visible = useStudioItemVisible();
  const menuPages = useMenuPages();
  const tabs = jobsWorkspaceTabs(pathname);
  const items = tabs?.items.filter(visible) ?? [];
  if (!tabs || items.length === 0) return null;

  return (
    <nav aria-label={tabs.label} className="jobs-topbar-nav" onKeyDown={walkNavLinks}>
      {items.map((item) => {
        const pages = item.id === 'writing-kit' ? menuPages(item) : null;
        if (pages) {
          return <SplitLink key={item.id} item={item} pages={pages} signedIn={signedIn} />;
        }
        return (
          <TopLink
            key={item.id}
            item={item}
            signedIn={signedIn}
            badge={badgeFor(item)}
            // A tab never repeats its workspace's name: the tracker reads "Applications".
            label={item.shortLabel === tabs.label ? item.label : undefined}
          />
        );
      })}
    </nav>
  );
}

/**
 * The Jobs header, the only Jobs chrome above the page (there is no footer):
 * every page in its group (Home · Market | Pipeline ▾, Inbox, Interviews |
 * AI Apply, Résumés, Writing Kit ▾), then the role search, the Hiring Studio
 * switch and the tools — Jump, credits, notifications and the ⚙ workspace
 * menu. Under Learn's header it is the module's sub-bar; standalone (phones,
 * tests) it is its own row. As the bar narrows each page's name folds to its
 * icon, and on a phone the pages that don't fit move into the ≡ drawer.
 *
 * Beside the unified rail (a signed-in member on a wider screen) the rail
 * already lists the workspaces, so the sub-bar turns to tools mode: the open
 * workspace's tabs, the role search and the tools, without ≡ or Hiring.
 */
export function JobsTopBar({ placement }: { placement: 'header' | 'page' }) {
  const { mobileNavOpen, setMobileNavOpen } = useJobsStudio();
  const { publicGroups, workspaceGroups, hiring } = useHeaderGroups();
  const badgeFor = useNavBadges();
  const menuPages = useMenuPages();
  const accessDenied = useJobsAccessDenied();
  const auth = useAuthOptional();
  const signedIn = Boolean(auth?.configured && !auth.loading && auth.userId && !auth.isAnonymous);
  const toolsMode = useJobsRailToolsMode(placement, signedIn);
  useNavigationFocusHandoff(JOBS_NAVIGATION, toolsMode ? JOBS_TAB_TARGETS : JOBS_DRAWER_TARGETS);
  const navAnchor = accessDenied ? {} : tourAnchor(TOUR_ANCHORS.jobsNav);

  // The ≡ drawer has no opener beside the rail; one left open at phone width shuts.
  useEffect(() => {
    if (toolsMode) setMobileNavOpen(false);
  }, [toolsMode, setMobileNavOpen]);

  return (
    <div
      className={cn('jobs-topbar', placement === 'header' && 'jobs-topbar--header')}
      data-mode={toolsMode ? 'tools' : 'full'}
    >
      <div className="jobs-topbar-row" {...(toolsMode ? navAnchor : {})}>
        {toolsMode ? (
          <WorkspaceTabs signedIn={signedIn} badgeFor={badgeFor} />
        ) : (
          <>
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open Jobs navigation"
              aria-expanded={mobileNavOpen}
              aria-haspopup="dialog"
              aria-controls="jobs-navigation"
              title="All Jobs pages"
              className="jobs-topbar-btn jobs-topbar-btn--icon jobs-topbar-btn--drawer"
            >
              <Menu className="h-4 w-4 shrink-0" aria-hidden />
              <span className="jobs-topbar-label">More</span>
            </button>

            <nav
              aria-label="Jobs"
              className="jobs-topbar-nav"
              onKeyDown={walkNavLinks}
              {...navAnchor}
            >
              <div className="jobs-topbar-cluster jobs-topbar-cluster--public">
                {publicGroups.map((group, index) => (
                  <Fragment key={group.id}>
                    {index > 0 ? (
                      <span className="jobs-topbar-sep jobs-topbar-sep--group" aria-hidden />
                    ) : null}
                    {group.items.map((item) => (
                      <TopLink key={item.id} item={item} signedIn={signedIn} />
                    ))}
                  </Fragment>
                ))}
              </div>

              <span className="jobs-topbar-sep jobs-topbar-sep--cluster" aria-hidden />

              <div
                className="jobs-topbar-cluster jobs-topbar-cluster--workspace"
                data-signed-in={signedIn ? 'true' : 'false'}
                role="group"
                aria-label="Workspace"
              >
                {workspaceGroups.map((group, index) => (
                  <Fragment key={group.id}>
                    {index > 0 ? (
                      <span className="jobs-topbar-sep jobs-topbar-sep--group" aria-hidden />
                    ) : null}
                    {group.items.map((item) => {
                      const badge = badgeFor(item);
                      const pages = menuPages(item);
                      return pages ? (
                        <SplitLink
                          key={item.id}
                          item={item}
                          pages={pages}
                          badge={badge}
                          signedIn={signedIn}
                        />
                      ) : (
                        <TopLink key={item.id} item={item} signedIn={signedIn} badge={badge} />
                      );
                    })}
                  </Fragment>
                ))}
              </div>
            </nav>
          </>
        )}

        <span className="jobs-topbar-spacer min-w-2 flex-1" />

        <div className="jobs-topbar-tools inline-flex items-center gap-1 rounded-lg border border-edge/60 bg-panel2/40 p-0.5">
          {signedIn && !accessDenied ? (
            <span className="jobs-topbar-role">
              <RoleSwitcher quiet />
            </span>
          ) : null}
          {hiring && !toolsMode ? (
            <>
              <TopLink
                item={STUDIO_EMPLOYER_ITEM}
                trail
                signedIn={signedIn}
                title="Switch to the employer workspace"
              />
              <span className="jobs-topbar-sep" aria-hidden />
            </>
          ) : null}
          <JobsHeaderTools signedIn={signedIn} />
        </div>
      </div>
    </div>
  );
}
