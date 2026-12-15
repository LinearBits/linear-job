import { Briefcase, Compass, House, Kanban, Sparkles, type LucideIcon } from 'lucide-react';
import type { JobsHue } from '@jobs/design/jobsHue';
import { JOBS_PATHS } from '@jobs/jobsPaths';

/**
 * Where an item sits when the bar is narrow: `core` items always show,
 * `secondary` items sit apart at the end (or inside "More" on phones).
 */
type JobsNavTier = 'core' | 'primary' | 'secondary';

export interface JobsNavItem {
  id: 'home' | 'discover' | 'pipeline' | 'apply' | 'employer';
  label: string;
  /** Phone-width label under the icon. */
  short: string;
  to: string;
  /** Additional route prefixes owned by this consolidated workspace. */
  aliases?: readonly string[];
  icon: LucideIcon;
  tier: JobsNavTier;
  /** The area's colour across its nav icon, section bar, and cards. */
  hue: JobsHue;
  /** Index routes match exactly so Home is not lit on every page; their aliases still prefix-match. */
  end?: boolean;
}

/**
 * Consolidated 5-workspace navigation:
 * 4 core candidate workspaces (Home, Discover, Pipeline, Apply Kit) + Hiring.
 */
const JOBS_NAV_ITEMS: readonly JobsNavItem[] = [
  {
    id: 'home',
    label: 'Home',
    short: 'Home',
    to: JOBS_PATHS.home,
    aliases: [JOBS_PATHS.search, JOBS_PATHS.companies],
    icon: House,
    tier: 'core',
    hue: 'teal',
    end: true,
  },
  {
    id: 'discover',
    label: 'Discover',
    short: 'Discover',
    to: JOBS_PATHS.market,
    icon: Compass,
    tier: 'core',
    hue: 'sky',
  },
  {
    id: 'pipeline',
    label: 'Pipeline',
    short: 'Pipeline',
    to: JOBS_PATHS.pipeline,
    aliases: [JOBS_PATHS.workSearch],
    icon: Kanban,
    tier: 'core',
    hue: 'amber',
  },
  {
    id: 'apply',
    label: 'Apply Kit',
    short: 'Apply Kit',
    to: JOBS_PATHS.resumes,
    aliases: [JOBS_PATHS.apply],
    icon: Sparkles,
    tier: 'core',
    hue: 'indigo',
  },
  {
    id: 'employer',
    label: 'Hiring',
    short: 'Hiring',
    to: JOBS_PATHS.employer,
    icon: Briefcase,
    tier: 'secondary',
    hue: 'orange',
  },
];

function pathMatchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** True when `pathname` belongs to the item (its path, an alias, or anything under them). */
function navItemMatches(item: JobsNavItem, pathname: string): boolean {
  if (item.end ? pathname === item.to : pathMatchesPrefix(pathname, item.to)) return true;
  return item.aliases?.some((alias) => pathMatchesPrefix(pathname, alias)) ?? false;
}

/** The nav item owning `pathname`, if any. */
export function activeNavItem(pathname: string): JobsNavItem | undefined {
  const normalized = pathname.replace(/\/+$/, '').toLowerCase() || '/';
  return JOBS_NAV_ITEMS.find((item) => navItemMatches(item, normalized));
}
