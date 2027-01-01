import { useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useScrollRow } from '@jobs/lib/dom/useScrollRow';
import { JobsNavLink } from './JobsNavLink';
import { resolveJobsRoute, shortLabel } from './jobsNav';
import { useJobsSignedIn, useJobsWorkspaces, useNavBadges } from './useJobsNav';

function JobsAreaTabsRow({
  workspace,
  activePageId,
  pathname,
}: {
  workspace: ReturnType<typeof useJobsWorkspaces>[number];
  activePageId: string | undefined;
  pathname: string;
}) {
  const signedIn = useJobsSignedIn();
  const badgeFor = useNavBadges();
  const navRef = useRef<HTMLElement>(null);
  // Counts load after the page and widen the tabs before the open one.
  const counts = workspace.pages.map((page) => badgeFor(page)?.count ?? 0).join();
  useScrollRow(navRef, { selector: '[aria-current="page"]', key: `${pathname} ${counts}` });

  return (
    <nav
      ref={navRef}
      aria-label={`${workspace.label} pages`}
      data-hue={workspace.hue}
      className="jobs-area-tabs"
    >
      <div className="jobs-area-tabs__row">
        <ul className="jobs-area-tabs__list">
          {workspace.pages.map((page) => (
            <li key={page.id}>
              <JobsNavLink
                to={page.to}
                icon={page.icon}
                label={shortLabel(page)}
                subtitle={page.subtitle}
                active={activePageId === page.id}
                badge={badgeFor(page)}
                requiresAuth={page.requiresAuth}
                signedIn={signedIn}
                className="jobs-area-tab"
              />
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}

/**
 * The open area's pages as one row of links under the header. The rail lists
 * the areas (Pipeline, Find jobs, Apply kit); this row lists what is inside
 * the open one. An area with a single page shows no row.
 */
export function JobsAreaTabs() {
  const { pathname } = useLocation();
  const workspaces = useJobsWorkspaces();
  const route = resolveJobsRoute(pathname);
  const workspace = workspaces.find((entry) => entry.id === route.workspace?.id);

  if (!workspace || workspace.pages.length < 2) return null;

  return (
    <JobsAreaTabsRow
      key={workspace.id}
      workspace={workspace}
      activePageId={route.page?.id}
      pathname={pathname}
    />
  );
}
