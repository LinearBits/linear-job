import { JOBS_SCHEDULER_SUBPATH, pagePath } from '@/lib/navigation/appRoute';

/**
 * Canonical Jobs routes on the app router (`/jobs/*`).
 * No nested `<BrowserRouter basename="/jobs">` is mounted; every link
 * resolves directly against `/`.
 */
export const JOBS_PATHS = {
  home: '/jobs',
  search: '/jobs/search',
  pipeline: '/jobs/pipeline',
  inbox: '/jobs/pipeline/inbox',
  interviews: '/jobs/pipeline/interviews',
  mockInterviews: '/jobs/pipeline/interviews/mock',
  scheduler: `/jobs${JOBS_SCHEDULER_SUBPATH}`,
  network: '/jobs/pipeline/network',
  resumes: '/jobs/resumes',
  resumeParser: '/jobs/resume-parser',
  resumeParserTemplates: '/jobs/resume-parser/templates',
  apply: '/jobs/apply',
  applyAI: '/jobs/apply/ai',
  applyProfile: '/jobs/apply/profile',
  applyCoverLetters: '/jobs/apply/cover-letters',
  applyTemplates: '/jobs/apply/templates',
  applyKits: '/jobs/apply/kits',
  market: '/jobs/market',
  salaries: '/jobs/market/salaries',
  companies: '/jobs/companies',
  employer: '/jobs/employer',
  workSearch: '/jobs/work-search',
  settings: '/jobs/settings',
  getStarted: '/jobs/get-started',
  connect: '/jobs/connect',
  extensionPrivacy: '/jobs/legal/browser-extension-privacy',
  extensionSupport: '/jobs/support/browser-extension',
} as const;

/** Root-relative URL of a Jobs path (already canonical under `/jobs`). */
export function jobsHref(path: string): string {
  const base = pagePath('jobs');
  if (
    path === base ||
    path.startsWith(`${base}/`) ||
    path.startsWith(`${base}?`) ||
    path.startsWith(`${base}#`)
  ) {
    return path;
  }
  return path === '/' ? base : `${base}${path}`;
}

/** Job search with one posting's detail drawer open. */
export function searchJobPath(jobId: string): string {
  return `${JOBS_PATHS.search}?job=${encodeURIComponent(jobId)}`;
}

/** Job search with a pre-applied query string (already `?`-prefixed or empty). */
export function searchPath(search = ''): string {
  return `${JOBS_PATHS.search}${search}`;
}

export function inboxThreadPath(threadId: string): string {
  return `${JOBS_PATHS.inbox}?thread=${encodeURIComponent(threadId)}`;
}

/** Inbox folders reachable by link (`?folder=`). */
export type InboxFolderParam =
  'inbox' | 'unread' | 'starred' | 'snoozed' | 'awaiting' | 'sent' | 'archived' | 'trash';

/**
 * The inbox opened on a folder, filtered to one application (`app`), or with
 * the compose dialog open and prefilled (`compose`). Compose links carry the
 * application so the new thread is filed under that role.
 */
export function inboxPath(
  options: {
    folder?: InboxFolderParam;
    app?: string;
    compose?: { to?: string; subject?: string; app?: string };
  } = {},
): string {
  const params = new URLSearchParams();
  if (options.folder && options.folder !== 'inbox') params.set('folder', options.folder);
  if (options.app) params.set('app', options.app);
  if (options.compose) {
    params.set('compose', '1');
    if (options.compose.to) params.set('to', options.compose.to);
    if (options.compose.subject) params.set('subject', options.compose.subject);
    if (options.compose.app) params.set('app', options.compose.app);
  }
  const query = params.toString();
  return query ? `${JOBS_PATHS.inbox}?${query}` : JOBS_PATHS.inbox;
}

/** The template library, optionally opened on one family or one template. */
export function templatesPath(options: { family?: string; template?: string } = {}): string {
  const params = new URLSearchParams();
  if (options.family) params.set('family', options.family);
  if (options.template) params.set('t', options.template);
  const query = params.toString();
  return query ? `${JOBS_PATHS.applyTemplates}?${query}` : JOBS_PATHS.applyTemplates;
}

/** The résumé editor's Matches side panel for the active résumé. */
export function resumeMatchesPath(): string {
  return `${JOBS_PATHS.resumes}?panel=matches`;
}

/** Learn pages Jobs links into, as root-relative hrefs (they leave the Jobs router). */
export const LEARN_LINKS = {
  certifications: () => pagePath('certifications'),
  practice: () => pagePath('problems'),
  plans: () => pagePath('plans'),
  encyclopedia: () => pagePath('tech'),
  interviewRoom: () => pagePath('interviews'),
  profile: () => pagePath('profile'),
  profileNotifications: () => `${pagePath('profile')}#notifications`,
  profileIntegrations: () => `${pagePath('profile')}#integrations`,
} as const;

/** One tab of a sectioned page (Job tracker, Auto-apply, Market insights). */
export interface JobsSectionTab {
  id: string;
  label: string;
  to: string;
}

type JobsSectionId = 'home' | 'discover' | 'pipeline' | 'apply';

/** The sub-pages of each sectioned area, in tab order. The first tab is the index route. */
export const JOBS_SECTION_TABS: Readonly<Record<JobsSectionId, readonly JobsSectionTab[]>> = {
  home: [
    { id: 'for-you', label: 'For you', to: JOBS_PATHS.home },
    { id: 'search', label: 'Find jobs', to: JOBS_PATHS.search },
    { id: 'companies', label: 'Companies', to: JOBS_PATHS.companies },
  ],
  discover: [
    { id: 'pulse', label: 'Trends', to: JOBS_PATHS.market },
    { id: 'salaries', label: 'Salaries', to: JOBS_PATHS.salaries },
  ],
  pipeline: [
    { id: 'applications', label: 'Tracker', to: JOBS_PATHS.pipeline },
    { id: 'inbox', label: 'Inbox', to: JOBS_PATHS.inbox },
    { id: 'interviews', label: 'Interviews', to: JOBS_PATHS.interviews },
    { id: 'scheduler', label: 'Scheduler', to: JOBS_PATHS.scheduler },
    { id: 'network', label: 'Network', to: JOBS_PATHS.network },
    { id: 'work-search', label: 'Work search', to: JOBS_PATHS.workSearch },
  ],
  apply: [
    { id: 'resumes', label: 'Résumés', to: JOBS_PATHS.resumes },
    { id: 'ai-apply', label: 'AI Apply', to: JOBS_PATHS.applyAI },
    { id: 'profile', label: 'Profile & answers', to: JOBS_PATHS.applyProfile },
    { id: 'cover-letters', label: 'Cover letters', to: JOBS_PATHS.applyCoverLetters },
    { id: 'templates', label: 'Templates', to: JOBS_PATHS.applyTemplates },
    { id: 'kits', label: 'Application kits', to: JOBS_PATHS.applyKits },
  ],
};

/**
 * Auto-apply cards that links open directly: the card's element `id` on its
 * page, and the in-module path with that anchor.
 */
export const APPLY_CARDS = {
  answers: { id: 'answers', to: `${JOBS_PATHS.applyProfile}#answers` },
  preferences: {
    id: 'apply-preferences',
    to: `${JOBS_PATHS.applyAI}?view=setup#apply-preferences`,
  },
  extension: { id: 'extension', to: `${JOBS_PATHS.applyAI}?view=setup#extension` },
} as const;
