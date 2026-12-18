import { useRef } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { cn } from '@/lib/utils/cn';
import { useScrollRow } from '@jobs/lib/dom/useScrollRow';
import type { JobsWorkspaceId } from '@jobs/shell/nav/jobsNav';
import { useJobsWorkspaces } from '@jobs/shell/nav/useJobsNav';

/**
 * A workspace's pages as a row of links, for a page standing outside the Jobs
 * header (tests, embeds). Links, not ARIA tabs: each is its own route, so the
 * current one carries `aria-current`. On phones only the current tab shows its
 * label; the others keep it as their accessible name.
 */
export function SectionTabs({ workspace, label }: { workspace: JobsWorkspaceId; label: string }) {
  const pages = useJobsWorkspaces().find((entry) => entry.id === workspace)?.pages ?? [];
  const navRef = useRef<HTMLElement>(null);
  const { pathname } = useLocation();

  // Keep the current tab in view (sideways only, so the page never jumps).
  useScrollRow(navRef, { selector: '[aria-current="page"]', key: pathname });

  return (
    <nav
      ref={navRef}
      aria-label={label}
      className="h-full overflow-x-auto overflow-y-hidden [scrollbar-width:none]"
    >
      <ul className="flex h-full min-w-max items-stretch gap-0.5">
        {pages.map(({ id, to, end, label: name, icon: Icon }) => (
          <li key={id} className="flex">
            <NavLink
              to={to}
              end={Boolean(end)}
              className={({ isActive }) =>
                cn(
                  'jobs-section-tab -mb-px inline-flex items-center gap-1.5 border-b-2 px-2 text-[13px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 sm:px-2.5',
                  isActive
                    ? 'border-accent text-ink'
                    : 'border-transparent text-ink3 hover:text-ink',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <Icon className="jobs-section-tab__icon h-3.5 w-3.5" aria-hidden />
                  <span className={isActive ? undefined : 'max-sm:sr-only'}>{name}</span>
                </>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
