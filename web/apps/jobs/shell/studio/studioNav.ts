import {
  Bot,
  Briefcase,
  Building2,
  CalendarClock,
  CheckSquare,
  FileText,
  House,
  Inbox,
  Kanban,
  LayoutTemplate,
  LifeBuoy,
  Mail,
  PackagePlus,
  PenTool,
  Plug,
  Rocket,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Telescope,
  TrendingUp,
  UserRound,
  Users,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { useCallback } from 'react';
import { useFeatureFlagReader } from '@/platform/config/useSiteConfigFeatures';
import type { JobsHue } from '@jobs/design/jobsHue';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import type { JobsModuleFlag } from '@jobs/lib/jobsModules';
import type { StudioPinInput } from './studioStore';

type StudioGroupId = 'command' | 'discover' | 'pipeline' | 'apply';

export interface StudioNavItem {
  id: string;
  label: string;
  shortLabel?: string;
  subtitle: string;
  to: string;
  aliases?: readonly string[];
  icon: LucideIcon;
  hue: JobsHue;
  end?: boolean;
  badgeKey?: 'inboxUnread' | 'aiAttention' | 'activeApplications';
  /**
   * Where the page's button lives: its own header button, or the ▾ menu
   * beside its group's lead button (Pipeline ▾ holds Work Search and Network).
   */
  place: 'header' | 'menu';
  /** Keeps its header button on a phone; the rest move into the ≡ drawer there. */
  phone?: boolean;
  /**
   * True when opening this page requires an authenticated member session;
   * a guest sees an auth gate / sign-in screen instead of the page.
   */
  requiresAuth?: boolean;
  /** The Jobs module flag that owns the page; the entry hides while it is off. */
  flag?: JobsModuleFlag;
}

export interface StudioNavGroup {
  id: StudioGroupId;
  label: string;
  /** The group's icon in the phone drawer. */
  icon: LucideIcon;
  hue: JobsHue;
  items: readonly StudioNavItem[];
}

export const STUDIO_NAV_GROUPS: readonly StudioNavGroup[] = [
  {
    id: 'command',
    label: 'Jobs',
    icon: House,
    hue: 'teal',
    items: [
      {
        id: 'home',
        label: 'Home',
        subtitle: 'Search jobs & companies, your week at a glance',
        to: JOBS_PATHS.home,
        aliases: [JOBS_PATHS.search, JOBS_PATHS.companies],
        icon: House,
        hue: 'teal',
        end: true,
        place: 'header',
        phone: true,
      },
    ],
  },
  {
    id: 'discover',
    label: 'Discover',
    icon: Telescope,
    hue: 'sky',
    items: [
      {
        id: 'market',
        flag: 'jobs_market',
        label: 'Market & Salaries',
        shortLabel: 'Market',
        subtitle: 'Trends & compensation bands',
        to: JOBS_PATHS.market,
        aliases: [JOBS_PATHS.salaries],
        icon: TrendingUp,
        hue: 'sky',
        end: true,
        place: 'header',
      },
    ],
  },
  {
    id: 'pipeline',
    label: 'Pipeline',
    icon: Workflow,
    hue: 'amber',
    items: [
      {
        id: 'tracker',
        label: 'Applications',
        shortLabel: 'Pipeline',
        subtitle: 'Kanban, table & follow-ups',
        to: JOBS_PATHS.pipeline,
        icon: Kanban,
        hue: 'amber',
        end: true,
        badgeKey: 'activeApplications',
        place: 'header',
        phone: true,
      },
      {
        id: 'inbox',
        flag: 'jobs_inbox',
        label: 'Inbox',
        subtitle: 'Recruiter & outreach threads',
        to: JOBS_PATHS.inbox,
        icon: Inbox,
        hue: 'amber',
        badgeKey: 'inboxUnread',
        place: 'header',
        phone: true,
        requiresAuth: true,
      },
      {
        id: 'interviews',
        flag: 'jobs_interviews',
        label: 'Interviews',
        subtitle: 'Sessions & booking links',
        to: JOBS_PATHS.interviews,
        aliases: [JOBS_PATHS.scheduler],
        icon: CalendarClock,
        hue: 'amber',
        place: 'header',
        requiresAuth: true,
      },
      {
        id: 'work-search',
        label: 'Work Search Log',
        shortLabel: 'Work Search',
        subtitle: 'Compliance & weekly activity',
        to: JOBS_PATHS.workSearch,
        icon: CheckSquare,
        hue: 'amber',
        place: 'menu',
      },
      {
        id: 'network',
        label: 'Network & Referrals',
        shortLabel: 'Network',
        subtitle: 'Warm contacts matched to active roles',
        to: JOBS_PATHS.network,
        icon: Users,
        hue: 'emerald',
        place: 'menu',
      },
    ],
  },
  {
    id: 'apply',
    label: 'Apply',
    icon: Send,
    hue: 'indigo',
    items: [
      {
        id: 'ai-apply',
        flag: 'jobs_ai_apply',
        label: 'AI Apply',
        subtitle: 'Swipe matches, queue & runs',
        to: JOBS_PATHS.applyAI,
        icon: Bot,
        hue: 'indigo',
        badgeKey: 'aiAttention',
        place: 'header',
        phone: true,
        requiresAuth: true,
      },
      {
        id: 'resumes',
        flag: 'jobs_resumes',
        label: 'Résumés',
        subtitle: 'Tailored PDFs & versions',
        to: JOBS_PATHS.resumes,
        icon: FileText,
        hue: 'indigo',
        place: 'header',
      },
      {
        id: 'writing-kit',
        flag: 'jobs_writing_kit',
        label: 'Writing Kit',
        subtitle: 'Answers, letters, templates & kits',
        to: JOBS_PATHS.applyProfile,
        aliases: [JOBS_PATHS.applyCoverLetters, JOBS_PATHS.applyTemplates, JOBS_PATHS.applyKits],
        icon: PenTool,
        hue: 'indigo',
        place: 'header',
        requiresAuth: true,
      },
    ],
  },
];

export interface StudioMenuPage {
  id: string;
  label: string;
  subtitle: string;
  to: string;
  icon: LucideIcon;
}

/** The Writing Kit's pages, listed in the ▾ beside its header button. */
export const WRITING_KIT_PAGES: readonly StudioMenuPage[] = [
  {
    id: 'profile',
    label: 'Profile & answers',
    subtitle: 'Autofill facts & reusable answers',
    to: JOBS_PATHS.applyProfile,
    icon: UserRound,
  },
  {
    id: 'cover-letters',
    label: 'Cover letters',
    subtitle: 'Generate, polish and keep letters',
    to: JOBS_PATHS.applyCoverLetters,
    icon: Mail,
  },
  {
    id: 'templates',
    label: 'Templates',
    subtitle: 'Ready-to-finish snippets & answers',
    to: JOBS_PATHS.applyTemplates,
    icon: LayoutTemplate,
  },
  {
    id: 'kits',
    label: 'Application kits',
    subtitle: 'Packaged application materials',
    to: JOBS_PATHS.applyKits,
    icon: PackagePlus,
  },
];

export const STUDIO_EMPLOYER_ITEM: StudioNavItem = {
  id: 'employer',
  flag: 'jobs_hiring',
  label: 'Hiring Studio',
  shortLabel: 'Hiring',
  subtitle: 'Roles, applicants & employer console',
  to: JOBS_PATHS.employer,
  icon: Briefcase,
  hue: 'orange',
  place: 'header',
  requiresAuth: true,
};

/** Pages reached from the header's tools and menus rather than its nav, with their breadcrumb group. */
const STUDIO_UTILITY_ITEMS: readonly (StudioNavItem & { group: string })[] = [
  {
    group: 'Account',
    id: 'settings',
    label: 'Settings',
    subtitle: 'Notifications, inbox, assistants & your data',
    to: JOBS_PATHS.settings,
    icon: Settings,
    hue: 'cyan',
    place: 'header',
    requiresAuth: true,
  },
  {
    group: 'Account',
    id: 'get-started',
    label: 'Get started',
    subtitle: 'Résumé, targets and AI Apply in four steps',
    to: JOBS_PATHS.getStarted,
    icon: Rocket,
    hue: 'teal',
    place: 'header',
    requiresAuth: true,
  },
  {
    group: 'Account',
    id: 'connect',
    flag: 'jobs_connectors',
    label: 'Connect an assistant',
    subtitle: 'Approve an AI assistant',
    to: JOBS_PATHS.connect,
    icon: Plug,
    hue: 'cyan',
    place: 'header',
    requiresAuth: true,
  },
  {
    group: 'Help',
    id: 'extension-privacy',
    label: 'Extension privacy policy',
    subtitle: 'What the Job Companion reads and stores',
    to: JOBS_PATHS.extensionPrivacy,
    icon: ShieldCheck,
    hue: 'cyan',
    place: 'header',
  },
  {
    group: 'Help',
    id: 'extension-support',
    label: 'Extension support',
    subtitle: 'Install, pair and troubleshoot the Job Companion',
    to: JOBS_PATHS.extensionSupport,
    icon: LifeBuoy,
    hue: 'cyan',
    place: 'header',
  },
];

/**
 * Whether a nav entry should show: always, unless its module flag is off.
 * Read once per render and pass the result to every list of entries.
 */
export function useStudioItemVisible(): (item: Pick<StudioNavItem, 'flag'>) => boolean {
  const readFlag = useFeatureFlagReader();
  return useCallback((item) => !item.flag || readFlag(item.flag), [readFlag]);
}

/** The nav groups with switched-off modules' entries removed, and empty groups dropped. */
export function visibleStudioGroups(
  groups: readonly StudioNavGroup[],
  visible: (item: StudioNavItem) => boolean,
): StudioNavGroup[] {
  return groups
    .map((group) => ({ ...group, items: group.items.filter(visible) }))
    .filter((group) => group.items.length > 0);
}

function matchesPrefix(pathname: string, candidate: string, end?: boolean): boolean {
  pathname = pathname.replace(/\/+$/, '').toLowerCase() || '/';
  if (candidate === JOBS_PATHS.home || end) {
    return pathname === candidate;
  }
  return pathname === candidate || pathname.startsWith(`${candidate}/`);
}

export function isStudioItemActive(item: StudioNavItem, pathname: string): boolean {
  if (item.aliases?.some((alias) => matchesPrefix(pathname, alias, false))) {
    return true;
  }
  return matchesPrefix(pathname, item.to, item.end);
}

/**
 * Sub-pages named in the breadcrumb. One with its own `pin` is pinned apart
 * from its parent (Home's views keep the ids their old pages had); the rest
 * pin under `page:<key>`, so pinning Scheduler never replaces an Interviews pin.
 */
const SUBROUTE_SUFFIXES: ReadonlyArray<{
  path: string;
  label: string;
  key?: string;
  pin?: { id: string; subtitle: string; icon: LucideIcon };
}> = [
  {
    path: JOBS_PATHS.search,
    label: 'Find jobs',
    pin: { id: 'search', subtitle: 'Every open tech role', icon: Search },
  },
  {
    path: JOBS_PATHS.companies,
    label: 'Companies',
    pin: { id: 'companies', subtitle: 'Employers hiring now', icon: Building2 },
  },
  { path: JOBS_PATHS.salaries, label: 'Salaries', key: 'market:salaries' },
  { path: JOBS_PATHS.scheduler, label: 'Scheduler', key: 'interviews:scheduler' },
  { path: JOBS_PATHS.mockInterviews, label: 'Mock interviews', key: 'interviews:mock' },
  { path: JOBS_PATHS.applyCoverLetters, label: 'Cover Letters', key: 'writing-kit:cover-letters' },
  { path: JOBS_PATHS.applyTemplates, label: 'Templates', key: 'writing-kit:templates' },
  { path: JOBS_PATHS.applyKits, label: 'Application kits', key: 'writing-kit:kits' },
];

export interface ResolvedStudioRoute {
  groupLabel: string;
  item: StudioNavItem;
  /** The page's own icon: a pinnable sub-page (Find jobs) has one apart from its item's. */
  icon: LucideIcon;
  subLabel?: string | undefined;
  hue: JobsHue;
  isEmployer: boolean;
  pinInput: StudioPinInput;
}

export function resolveStudioRoute(pathname: string): ResolvedStudioRoute {
  if (matchesPrefix(pathname, STUDIO_EMPLOYER_ITEM.to)) {
    return {
      groupLabel: 'Employer',
      item: STUDIO_EMPLOYER_ITEM,
      icon: STUDIO_EMPLOYER_ITEM.icon,
      hue: STUDIO_EMPLOYER_ITEM.hue,
      isEmployer: true,
      pinInput: {
        id: `page:${STUDIO_EMPLOYER_ITEM.id}`,
        kind: 'page',
        label: STUDIO_EMPLOYER_ITEM.label,
        subtitle: STUDIO_EMPLOYER_ITEM.subtitle,
        to: STUDIO_EMPLOYER_ITEM.to,
      },
    };
  }

  for (const group of STUDIO_NAV_GROUPS) {
    for (const item of group.items) {
      if (isStudioItemActive(item, pathname)) {
        const sub = SUBROUTE_SUFFIXES.find((entry) => matchesPrefix(pathname, entry.path));
        return {
          groupLabel: group.label,
          item,
          icon: sub?.pin?.icon ?? item.icon,
          subLabel: sub?.label,
          hue: item.hue,
          isEmployer: false,
          pinInput: sub?.pin
            ? {
                id: `page:${sub.pin.id}`,
                kind: 'page',
                label: sub.label,
                subtitle: sub.pin.subtitle,
                to: sub.path,
              }
            : {
                id: `page:${sub?.key ?? item.id}`,
                kind: 'page',
                label: sub ? `${item.label} · ${sub.label}` : item.label,
                subtitle: item.subtitle,
                to: sub ? sub.path : item.to,
              },
        };
      }
    }
  }

  const utility = STUDIO_UTILITY_ITEMS.find((item) => matchesPrefix(pathname, item.to));
  if (utility) {
    return {
      groupLabel: utility.group,
      item: utility,
      icon: utility.icon,
      hue: utility.hue,
      isEmployer: false,
      pinInput: {
        id: `page:${utility.id}`,
        kind: 'page',
        label: utility.label,
        subtitle: utility.subtitle,
        to: utility.to,
      },
    };
  }

  const fallbackGroup = STUDIO_NAV_GROUPS[0]!;
  const fallback = fallbackGroup.items[0]!;
  return {
    groupLabel: fallbackGroup.label,
    item: fallback,
    icon: fallback.icon,
    hue: fallback.hue,
    isEmployer: false,
    pinInput: {
      id: `page:${fallback.id}`,
      kind: 'page',
      label: fallback.label,
      subtitle: fallback.subtitle,
      to: fallback.to,
    },
  };
}

/**
 * The browser tab's title for a Jobs path: the page (or its sub-page), its
 * group, then "Jobs" — "Inbox · Pipeline · Jobs", "Settings · Jobs". Home's
 * own view is just "Jobs".
 */
export function studioPageTitle(pathname: string): string {
  const route = resolveStudioRoute(pathname);
  if (route.item.id === 'home' && !route.subLabel) return 'Jobs';
  const page = route.subLabel ?? route.item.label;
  const group =
    route.isEmployer || ['Jobs', 'Account', 'Help'].includes(route.groupLabel)
      ? null
      : route.groupLabel;
  return [page, group, 'Jobs'].filter(Boolean).join(' · ');
}
