import { useRef } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  Activity,
  Banknote,
  Bot,
  Building2,
  CalendarCheck2,
  CalendarClock,
  FileText,
  Inbox,
  Kanban,
  LayoutTemplate,
  ListChecks,
  Mail,
  ScrollText,
  Search,
  Settings2,
  Sparkles,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useFeatureFlagReader } from '@/platform/config/useSiteConfigFeatures';
import { JOBS_SECTION_TABS, type JobsSectionTab } from '@jobs/jobsPaths';
import { useScrollRow } from '@jobs/lib/dom/useScrollRow';
import { jobsModuleForPath } from '@jobs/lib/jobsModules';
import { useJobsStudioOptional } from '@jobs/shell/studio/JobsStudioContext';

/** Each sub-page's icon, by tab id. */
const TAB_ICONS: Readonly<Record<string, LucideIcon>> = {
  'for-you': Sparkles,
  search: Search,
  applications: Kanban,
  inbox: Inbox,
  interviews: CalendarCheck2,
  scheduler: CalendarClock,
  'work-search': ScrollText,
  resumes: FileText,
  overview: ListChecks,
  'ai-apply': Bot,
  profile: UserRound,
  'cover-letters': Mail,
  templates: LayoutTemplate,
  settings: Settings2,
  pulse: Activity,
  salaries: Banknote,
  companies: Building2,
};

export interface SectionTab extends JobsSectionTab {
  badge?: number;
  badgeLabel?: string;
}

/**
 * The sub-page links of a sectioned area (Job tracker, Auto-apply, Market insights), sized
 * for the 40px section bar. Links, not ARIA tabs: each is its own route, so the
 * current one carries `aria-current`. On phones only the current tab shows its
 * label; the others keep it as their accessible name.
 */
export function SectionTabs({
  label,
  tabs: allTabs,
}: {
  label: string;
  tabs: readonly SectionTab[];
}) {
  const inStudio = useJobsStudioOptional() !== null;
  const readFlag = useFeatureFlagReader();
  // A switched-off module's tab goes; its page would only say it is off.
  const tabs = allTabs.filter((tab) => {
    const owner = jobsModuleForPath(tab.to);
    return !owner || readFlag(owner);
  });
  const index = allTabs[0]?.to;
  const navRef = useRef<HTMLElement>(null);
  const { pathname } = useLocation();

  // Keep the current tab in view (sideways only, so the page never jumps) and
  // fade an edge that hides more tabs.
  useScrollRow(navRef, { selector: '[aria-current="page"]', key: pathname });

  // The studio rail lists the Apply Kit pages; framed sections drop their own
  // tabs there (JobsSectionFrame), and Home keeps its views.
  if (inStudio && allTabs === JOBS_SECTION_TABS.apply) return null;

  return (
    <nav
      ref={navRef}
      aria-label={label}
      className="h-full overflow-x-auto overflow-y-hidden [scrollbar-width:none]"
    >
      <ul className="flex h-full min-w-max items-stretch gap-0.5">
        {tabs.map((tab) => {
          const Icon = TAB_ICONS[tab.id];
          return (
            <li key={tab.id} className="flex">
              <NavLink
                to={tab.to}
                end={tab.to === index}
                className={({ isActive }) =>
                  cn(
                    'jobs-section-tab -mb-px inline-flex items-center gap-1.5 border-b-2 px-2 text-[13px] font-medium sm:px-2.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60',
                    isActive
                      ? 'border-accent text-ink'
                      : 'border-transparent text-ink3 hover:text-ink',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    {Icon ? (
                      <Icon className="jobs-section-tab__icon h-3.5 w-3.5" aria-hidden />
                    ) : null}
                    <span className={Icon && !isActive ? 'max-sm:sr-only' : undefined}>
                      {tab.label}
                    </span>
                    {tab.badge ? (
                      <span
                        className="inline-flex h-[1.125rem] items-center gap-1 rounded-md bg-[var(--jobs-muted-fill)] px-1.5 text-[length:var(--fs-2xs)] font-medium tabular-nums text-ink2"
                        aria-label={tab.badgeLabel ?? String(tab.badge)}
                      >
                        <span className="size-1.5 rounded-full bg-accent" aria-hidden />
                        {tab.badge > 99 ? '99+' : tab.badge}
                      </span>
                    ) : null}
                  </>
                )}
              </NavLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
