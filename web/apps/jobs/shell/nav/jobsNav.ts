import {
  Activity,
  Banknote,
  Bot,
  Briefcase,
  Building2,
  CalendarCheck2,
  CalendarClock,
  Compass,
  FileText,
  House,
  Inbox,
  Kanban,
  LayoutDashboard,
  LayoutTemplate,
  LifeBuoy,
  Mail,
  Mic,
  PackagePlus,
  PenTool,
  Plug,
  Rocket,
  ScrollText,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  UserRound,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { JobsHue } from '@jobs/design/jobsHue';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import type { JobsModuleFlag } from '@jobs/lib/jobsModules';
import { JOBS_SETTINGS_NAV_SUBROUTES } from './jobsSettingsNav';

/**
 * The one map of Jobs navigation. The header, the phone drawer, the page bar,
 * tab titles and pin icons all read it; nothing else lists Jobs pages.
 *
 * A workspace groups pages; a page may group children (the Writing Kit) and
 * own sub-routes that are not pages of their own (Scheduler under Interviews).
 */

export type JobsBadgeKey = 'activeApplications' | 'inboxUnread';

export interface JobsNavLeaf {
  id: string;
  label: string;
  /** Shorter label for the header; defaults to `label`. */
  short?: string;
  subtitle: string;
  to: string;
  icon: LucideIcon;
  /** Extra words the Jump palette matches on. */
  keywords?: string;
  /** Index routes match exactly instead of by prefix. */
  end?: boolean;
}

export interface JobsNavSubroute {
  path: string;
  label: string;
  subtitle: string;
  icon: LucideIcon;
  keywords?: string;
}

export interface JobsNavPage extends JobsNavLeaf {
  /** The Jobs module flag that owns the page; the entry hides while it is off. */
  flag?: JobsModuleFlag;
  /** A guest sees a sign-in screen instead of the page. */
  requiresAuth?: boolean;
  badge?: JobsBadgeKey;
  /** Children replace the page in a menu. Subroutes appear in addition to it. */
  children?: readonly JobsNavLeaf[];
  subrouteLabel?: string;
  subroutes?: readonly JobsNavSubroute[];
}

export type JobsWorkspaceId = 'home' | 'discover' | 'pipeline' | 'apply' | 'employer';

export interface JobsWorkspace {
  id: JobsWorkspaceId;
  label: string;
  /** Compact name for the workspace switcher. */
  short?: string;
  icon: LucideIcon;
  hue: JobsHue;
  /** Sits apart at the end of the switcher (the employer side). */
  secondary?: boolean;
  pages: readonly JobsNavPage[];
}

export const JOBS_WORKSPACES: readonly JobsWorkspace[] = [
  {
    id: 'home',
    label: 'Home',
    icon: House,
    hue: 'teal',
    pages: [
      {
        id: 'home',
        label: 'For you',
        subtitle: 'Your week at a glance',
        keywords: 'dashboard overview',
        to: JOBS_PATHS.home,
        icon: LayoutDashboard,
        end: true,
      },
      {
        id: 'search',
        label: 'Scout & Intake',
        short: 'Scout',
        subtitle: 'Capture any live job URL or JD into Pipeline & AI Apply',
        keywords: 'search scout intake url paste capture jobs',
        to: JOBS_PATHS.search,
        icon: Search,
      },
      {
        id: 'companies',
        label: 'Company Radar',
        short: 'Radar',
        subtitle: '2,325 tech employers — open live ATS boards',
        keywords: 'employers directory radar companies watchlist',
        to: JOBS_PATHS.companies,
        icon: Building2,
      },
    ],
  },
  {
    id: 'discover',
    label: 'Comp Lab',
    icon: Compass,
    hue: 'sky',
    pages: [
      {
        id: 'market',
        flag: 'jobs_market',
        label: 'Offer Lab',
        subtitle: 'Model total comp & compare offers client-side',
        keywords: 'offer calculator total comp equity market',
        to: JOBS_PATHS.market,
        icon: Activity,
        end: true,
      },
      {
        id: 'salaries',
        flag: 'jobs_market',
        label: 'Comp Bands',
        subtitle: 'Official reference pay bands by role and level',
        keywords: 'compensation pay ranges salaries benchmarks',
        to: JOBS_PATHS.salaries,
        icon: Banknote,
      },
    ],
  },
  {
    id: 'pipeline',
    label: 'Pipeline',
    icon: Kanban,
    hue: 'amber',
    pages: [
      {
        id: 'tracker',
        label: 'Applications',
        subtitle: 'Track stages and follow-ups',
        keywords: 'board table tracker kanban',
        to: JOBS_PATHS.pipeline,
        icon: Kanban,
        end: true,
        badge: 'activeApplications',
      },
      {
        id: 'follow-ups',
        label: 'Follow-ups',
        subtitle: 'Due, upcoming & outreach history',
        keywords: 'followups reminders outreach history overdue',
        to: JOBS_PATHS.followUps,
        icon: CalendarClock,
        end: true,
      },
      {
        id: 'inbox',
        flag: 'jobs_inbox',
        label: 'Inbox',
        subtitle: 'Read and reply to recruiters',
        keywords: 'mail messages threads',
        to: JOBS_PATHS.inbox,
        icon: Inbox,
        badge: 'inboxUnread',
        requiresAuth: true,
      },
      {
        id: 'interviews',
        flag: 'jobs_interviews',
        label: 'Interviews',
        subtitle: 'Review upcoming and past sessions',
        keywords: 'prep requests',
        to: JOBS_PATHS.interviews,
        icon: CalendarCheck2,
        requiresAuth: true,
        subrouteLabel: 'Interview tools',
        subroutes: [
          {
            path: JOBS_PATHS.scheduler,
            label: 'Scheduler',
            subtitle: 'Set availability and share booking links',
            icon: CalendarClock,
            keywords: 'calendar availability booking',
          },
          {
            path: JOBS_PATHS.mockInterviews,
            label: 'Mock interviews',
            subtitle: 'Practice for an interview',
            icon: Mic,
            keywords: 'practice rehearse questions',
          },
        ],
      },
      {
        id: 'work-search',
        label: 'Work Search Log',
        short: 'Work Search',
        subtitle: 'Record your weekly job search',
        keywords: 'unemployment record log pdf',
        to: JOBS_PATHS.workSearch,
        icon: ScrollText,
      },
      {
        id: 'network',
        label: 'Network & Referrals',
        short: 'Network',
        subtitle: 'Find contacts for your open roles',
        keywords: 'contacts recruiters networking follow up',
        to: JOBS_PATHS.network,
        icon: Users,
      },
    ],
  },
  {
    id: 'apply',
    label: 'Apply Kit',
    short: 'Apply',
    icon: Sparkles,
    hue: 'indigo',
    pages: [
      {
        id: 'ai-apply',
        flag: 'jobs_ai_apply',
        label: 'AI Apply',
        subtitle: 'Review matches and queued jobs',
        keywords: 'automation queue matches',
        to: JOBS_PATHS.applyAI,
        icon: Bot,
        requiresAuth: true,
      },
      {
        id: 'resumes',
        flag: 'jobs_resumes',
        label: 'Résumés',
        subtitle: 'Edit and tailor your résumés',
        keywords: 'cv studio matches',
        to: JOBS_PATHS.resumes,
        icon: FileText,
      },
      {
        id: 'writing-kit',
        flag: 'jobs_writing_kit',
        label: 'Writing Kit',
        subtitle: 'Answers, letters, templates & kits',
        to: JOBS_PATHS.applyProfile,
        icon: PenTool,
        requiresAuth: true,
        children: [
          {
            id: 'profile',
            label: 'Profile & answers',
            subtitle: 'Save details for application forms',
            keywords: 'writing screening answers',
            to: JOBS_PATHS.applyProfile,
            icon: UserRound,
          },
          {
            id: 'cover-letters',
            label: 'Cover letters',
            subtitle: 'Write a letter for a specific role',
            keywords: 'writing',
            to: JOBS_PATHS.applyCoverLetters,
            icon: Mail,
          },
          {
            id: 'templates',
            label: 'Templates',
            subtitle: 'Reuse messages and follow-ups',
            keywords: 'emails follow up thank you referral linkedin cover letter answers resume',
            to: JOBS_PATHS.applyTemplates,
            icon: LayoutTemplate,
          },
          {
            id: 'kits',
            label: 'Application kits',
            subtitle: 'Collect your materials for each job',
            keywords: 'writing bundle resume letter answers',
            to: JOBS_PATHS.applyKits,
            icon: PackagePlus,
          },
        ],
      },
    ],
  },
  {
    id: 'employer',
    label: 'Hiring',
    icon: Briefcase,
    hue: 'orange',
    secondary: true,
    pages: [
      {
        id: 'employer',
        flag: 'jobs_hiring',
        label: 'Hiring Studio',
        subtitle: 'Roles, applicants & employer console',
        keywords: 'employer workspace roles candidates applicants',
        to: JOBS_PATHS.employer,
        icon: Briefcase,
        requiresAuth: true,
      },
    ],
  },
];

/** Pages reached from the header's tools and menus rather than a workspace. */
export const JOBS_UTILITY_PAGES: readonly JobsNavPage[] = [
  {
    id: 'settings',
    label: 'Settings',
    subtitle: 'Search, matching, pipeline, inbox, AI providers, display & data',
    keywords: 'settings preferences notifications inbox assistants telegram export data account',
    to: JOBS_PATHS.settings,
    icon: Settings,
    subrouteLabel: 'Settings sections',
    subroutes: JOBS_SETTINGS_NAV_SUBROUTES,
  },
  {
    id: 'get-started',
    label: 'Get started',
    subtitle: 'Résumé, targets and AI Apply in four steps',
    keywords: 'onboarding guided setup guide first steps',
    to: JOBS_PATHS.getStarted,
    icon: Rocket,
    requiresAuth: true,
  },
  {
    id: 'connect',
    flag: 'jobs_connectors',
    label: 'Connect an assistant',
    subtitle: 'Approve an AI assistant',
    keywords: 'assistant ai mcp approve',
    to: JOBS_PATHS.connect,
    icon: Plug,
    requiresAuth: true,
  },
  {
    id: 'extension-privacy',
    label: 'Extension privacy policy',
    flag: 'jobs_extension',
    subtitle: 'What the Job Companion reads and stores',
    keywords: 'companion chrome data',
    to: JOBS_PATHS.extensionPrivacy,
    icon: ShieldCheck,
  },
  {
    id: 'extension-support',
    label: 'Extension support',
    flag: 'jobs_extension',
    subtitle: 'Install, pair and troubleshoot the Job Companion',
    keywords: 'help install pair troubleshoot companion chrome',
    to: JOBS_PATHS.extensionSupport,
    icon: LifeBuoy,
  },
];

function normalize(pathname: string): string {
  return pathname.split(/[?#]/)[0]!.replace(/\/+$/, '').toLowerCase() || '/';
}

function matchesPath(pathname: string, target: string, end?: boolean): boolean {
  const path = normalize(pathname);
  return end ? path === target : path === target || path.startsWith(`${target}/`);
}

/** True when `pathname` is this leaf's page (or, for a page, one of its children or sub-routes). */
export function isNavActive(entry: JobsNavLeaf | JobsNavPage, pathname: string): boolean {
  if (matchesPath(pathname, entry.to, entry.end)) return true;
  const page = entry as JobsNavPage;
  return Boolean(
    page.children?.some((child) => matchesPath(pathname, child.to)) ||
    page.subroutes?.some((sub) => matchesPath(pathname, sub.path)),
  );
}

/** A workspace's or page's display label in the header. */
export function shortLabel(entry: JobsNavLeaf | JobsWorkspace): string {
  return entry.short ?? entry.label;
}

/** A menu and its drawer branch share the same order, links and access rules. */
export function workspaceSections(workspace: JobsWorkspace) {
  const main = workspace.pages
    .filter((page) => !page.children?.length)
    .map((page) => ({ page, entry: page, to: page.to }));
  const groups = workspace.pages.flatMap((page) => {
    const entries = page.children ?? page.subroutes;
    if (!entries?.length) return [];
    return [
      {
        label: page.subrouteLabel ?? page.label,
        links: entries.map((entry) => ({ page, entry, to: 'to' in entry ? entry.to : entry.path })),
      },
    ];
  });
  return main.length ? [{ label: workspace.label, links: main }, ...groups] : groups;
}

/** The workspace's landing address: its first page a guest can open, for a guest. */
export function workspaceHref(workspace: JobsWorkspace, signedIn: boolean): string {
  const open = signedIn ? undefined : workspace.pages.find((page) => !page.requiresAuth);
  return (open ?? workspace.pages[0])?.to ?? JOBS_PATHS.home;
}

/** Workspaces with switched-off modules' pages removed, and any left empty dropped. */
export function visibleWorkspaces(
  workspaces: readonly JobsWorkspace[],
  visible: (page: JobsNavPage) => boolean,
): JobsWorkspace[] {
  return workspaces
    .map((workspace) => ({ ...workspace, pages: workspace.pages.filter(visible) }))
    .filter((workspace) => workspace.pages.length > 0);
}

export interface JobsRoute {
  /** Null on utility pages (Settings, Get started, help) and pages outside the nav. */
  workspace: JobsWorkspace | null;
  /** Null on pages outside the nav (the Résumé Parser, a missing page). */
  page: JobsNavPage | null;
  /** The open child (Cover letters) or sub-route (Scheduler), when one is. */
  leaf: JobsNavLeaf | JobsNavSubroute | null;
  /** The icon of what is open: the leaf's, else the page's. */
  icon: LucideIcon;
  hue: JobsHue;
}

/** Where `pathname` sits in the nav; nothing is lit on a page outside it. */
export function resolveJobsRoute(pathname: string): JobsRoute {
  for (const workspace of JOBS_WORKSPACES) {
    for (const page of workspace.pages) {
      if (!isNavActive(page, pathname)) continue;
      const leaf =
        page.subroutes?.find((sub) => matchesPath(pathname, sub.path)) ??
        page.children?.find((child) => matchesPath(pathname, child.to)) ??
        null;
      return { workspace, page, leaf, icon: leaf?.icon ?? page.icon, hue: workspace.hue };
    }
  }
  const utility = JOBS_UTILITY_PAGES.find((page) => matchesPath(pathname, page.to));
  if (utility) {
    const leaf =
      utility.subroutes?.find((sub) => matchesPath(pathname, sub.path)) ?? null;
    return {
      workspace: null,
      page: utility,
      leaf,
      icon: leaf?.icon ?? utility.icon,
      hue: 'teal',
    };
  }
  return { workspace: null, page: null, leaf: null, icon: House, hue: 'teal' };
}

/**
 * The browser tab's title: the open page (or child), its workspace, then
 * "Jobs" — "Inbox · Pipeline · Jobs". Home's views, single-page workspaces and
 * utility pages skip the middle step; Home's own view and pages outside the
 * nav are just "Jobs".
 */
export function jobsPageTitle(pathname: string): string {
  const { workspace, page, leaf } = resolveJobsRoute(pathname);
  if (!page || (workspace?.id === 'home' && page.end)) return 'Jobs';
  const named = leaf && leaf !== page.children?.[0] ? leaf : page;
  const group =
    workspace && workspace.id !== 'home' && workspace.pages.length > 1 ? workspace.label : null;
  return [named.label, group, 'Jobs'].filter(Boolean).join(' · ');
}

export interface JobsDestination {
  id: string;
  /** The module whose switch hides it. */
  flag?: JobsModuleFlag;
  /** "Pipeline · Inbox", "Writing Kit · Templates", "Settings". */
  label: string;
  icon: LucideIcon;
  to: string;
  keywords: string;
}

/**
 * Every place the nav can take you, named the way the header shows it: a
 * page under its workspace, a child or sub-route under its page, a utility
 * page on its own. The Jump palette lists these.
 */
export const JOBS_DESTINATIONS: readonly JobsDestination[] = [
  ...JOBS_WORKSPACES.flatMap((workspace) =>
    workspace.pages.flatMap((page): JobsDestination[] => {
      const words = (...parts: (string | undefined)[]) =>
        [workspace.label, page.label, ...parts].filter(Boolean).join(' ').toLowerCase();
      if (page.children) {
        return page.children.map((child) => ({
          id: `${page.id}:${child.id}`,
          ...(page.flag ? { flag: page.flag } : {}),
          label: `${page.label} · ${child.label}`,
          icon: child.icon,
          to: child.to,
          keywords: words(child.label, child.keywords),
        }));
      }
      const flag = page.flag ? { flag: page.flag } : {};
      const own: JobsDestination = {
        id: page.id,
        ...flag,
        label: workspace.pages.length > 1 ? `${workspace.label} · ${page.label}` : page.label,
        icon: page.icon,
        to: page.to,
        keywords: words(page.keywords),
      };
      const subs = (page.subroutes ?? []).map((sub) => ({
        id: `${page.id}:${sub.label.toLowerCase().replace(/\s+/g, '-')}`,
        ...flag,
        label: `${page.label} · ${sub.label}`,
        icon: sub.icon,
        to: sub.path,
        keywords: words(sub.label, sub.keywords),
      }));
      return [own, ...subs];
    }),
  ),
  ...JOBS_UTILITY_PAGES.flatMap((page): JobsDestination[] => {
    const own: JobsDestination = {
      id: page.id,
      ...(page.flag ? { flag: page.flag } : {}),
      label: page.label,
      icon: page.icon,
      to: page.to,
      keywords: [page.label, page.keywords].filter(Boolean).join(' ').toLowerCase(),
    };
    const subs: JobsDestination[] = (page.subroutes ?? []).map((sub) => ({
      id: `${page.id}:${sub.label.toLowerCase().replace(/\s+/g, '-')}`,
      ...(page.flag ? { flag: page.flag } : {}),
      label: `${page.label} · ${sub.label}`,
      icon: sub.icon,
      to: sub.path,
      keywords: [page.label, sub.label, sub.keywords].filter(Boolean).join(' ').toLowerCase(),
    }));
    return [own, ...subs];
  }),
];
