import { useRef, type ReactNode } from 'react';
import {
  BriefcaseBusinessIcon,
  BriefcaseIcon,
  InboxIcon,
  LayoutDashboardIcon,
  SettingsIcon,
  UsersIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useScrollRow } from '@jobs/lib/dom/useScrollRow';
import { TOUR_ANCHORS, tourAnchor } from '@/shell/jobsHostSeam';
import type { EmployerWorkspaceRoute } from './types';

export const EMPLOYER_NAVIGATION: Array<{
  route: EmployerWorkspaceRoute;
  label: string;
  icon: typeof LayoutDashboardIcon;
}> = [
  { route: 'dashboard', label: 'Overview', icon: LayoutDashboardIcon },
  { route: 'jobs', label: 'Roles', icon: BriefcaseBusinessIcon },
  { route: 'candidates', label: 'Candidates', icon: UsersIcon },
  { route: 'inbox', label: 'Inbox', icon: InboxIcon },
  { route: 'settings', label: 'Settings', icon: SettingsIcon },
];

/** The workspace views. A row too narrow for them scrolls and fades the edge it cuts. */
export function HiringTabs({
  active,
  onNavigate,
}: {
  active: EmployerWorkspaceRoute;
  onNavigate: (route: EmployerWorkspaceRoute) => void;
}) {
  const navRef = useRef<HTMLElement>(null);
  useScrollRow(navRef, { selector: '[aria-current="page"]', key: active });
  return (
    <nav
      ref={navRef}
      aria-label="Hiring"
      className="h-full overflow-x-auto overflow-y-hidden [scrollbar-width:none]"
    >
      <ul className="flex h-full min-w-max items-stretch gap-0.5">
        {EMPLOYER_NAVIGATION.map(({ route: itemRoute, label, icon: Icon }) => {
          const current = active === itemRoute;
          return (
            <li key={itemRoute} className="flex">
              <button
                tabIndex={0}
                type="button"
                aria-current={current ? 'page' : undefined}
                onClick={() => onNavigate(itemRoute)}
                className={cn(
                  'jobs-section-tab -mb-px inline-flex items-center gap-1.5 border-b-2 px-2.5 text-[13px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60',
                  current
                    ? 'border-accent text-ink'
                    : 'border-transparent text-ink3 hover:text-ink',
                )}
              >
                <Icon className="jobs-section-tab__icon size-3.5 max-sm:hidden" aria-hidden />
                {label}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * The Hiring section bar: the section's icon and title, the workspace views,
 * and its tools on the right. Mirrors `JobsSectionBar`, whose tabs are route
 * links; these views are buttons so unsaved Roles and Settings edits can stop
 * the switch, and the workspace also renders outside a router.
 */
export function HiringBar({ nav, tools }: { nav?: ReactNode; tools?: ReactNode }) {
  return (
    <div
      className="jobs-section-bar z-20 flex h-11 shrink-0 items-stretch gap-3 border-b border-border-default bg-surface-100 px-3 sm:px-4"
      {...tourAnchor(TOUR_ANCHORS.jobsSection)}
    >
      <div className={cn('flex min-w-0 shrink-0 items-center gap-2', nav && 'max-lg:sr-only')}>
        <BriefcaseIcon className="size-3.5 shrink-0 text-[var(--jh,var(--accent))]" aria-hidden />
        <h1 className="truncate text-[13px] font-semibold tracking-tight text-foreground">
          Hiring
        </h1>
      </div>
      {nav ? (
        <>
          <span
            aria-hidden
            className="hidden h-5 w-px shrink-0 self-center bg-border-default lg:block"
          />
          <div className="min-w-0 flex-1">{nav}</div>
        </>
      ) : (
        <div className="flex-1" />
      )}
      {tools ? <div className="flex shrink-0 items-center gap-1.5">{tools}</div> : null}
    </div>
  );
}
