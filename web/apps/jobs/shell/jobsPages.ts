import { preloadableLazy } from '@/shell/preloadableLazy';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { AIApplyPage, ApplyKitLayout, WritingKitHubPage } from '@jobs/shell/apply';
import {
  ApplicationsPage,
  FollowUpsPage,
  InboxPage,
  InterviewsHubPage,
  NetworkCrmPage,
  PipelineLayout,
} from '@jobs/shell/pipeline';

export const JobsHome = preloadableLazy(() =>
  import('@jobs/shell/dashboard/JobsHome').then((m) => m.JobsHome),
);
export const JobsOverviewPage = preloadableLazy(() =>
  import('@jobs/shell/onboarding/JobsOverviewPage').then((m) => m.JobsOverviewPage),
);
export const JobsSearchRoute = preloadableLazy(() =>
  import('@jobs/shell/hub/job-search/JobsSearchRoute').then((m) => m.JobsSearchRoute),
);
export const CompaniesPage = preloadableLazy(() =>
  import('@jobs/shell/market').then((m) => m.CompaniesPage),
);
export const ResumesPage = preloadableLazy(() =>
  import('@jobs/shell/resumes/ResumesPage').then((m) => m.ResumesPage),
);
export const MarketLayout = preloadableLazy(() =>
  import('@jobs/shell/market').then((m) => m.MarketLayout),
);
export const MarketHubPage = preloadableLazy(() =>
  import('@jobs/shell/market').then((m) => m.MarketHubPage),
);
export const JobsSettingsPage = preloadableLazy(() =>
  import('@jobs/shell/settings/JobsSettingsPage').then((m) => m.JobsSettingsPage),
);
export const PrivateWorkspace = preloadableLazy(() =>
  import('@jobs/shell/privateWorkspace/PrivateWorkspace').then((m) => m.default),
);
export const GetStartedPage = preloadableLazy(() =>
  import('@jobs/shell/onboarding/GetStartedPage').then((m) => m.GetStartedPage),
);
export const ConnectAppPage = preloadableLazy(() =>
  import('@jobs/shell/settings/ConnectAppPage').then((m) => m.ConnectAppPage),
);
export const EmployerRoute = preloadableLazy(() =>
  import('@jobs/shell/employer/EmployerRoute').then((m) => m.EmployerRoute),
);
export const WorkSearchPage = preloadableLazy(() =>
  import('@jobs/shell/hub/workSearch/WorkSearchPage').then((m) => m.WorkSearchPage),
);

type Page = { preload: () => Promise<unknown> };

const INTERVIEWS = [PipelineLayout, InterviewsHubPage];
const WRITING_KIT = [ApplyKitLayout, WritingKitHubPage];
const AI_APPLY = [ApplyKitLayout, AIApplyPage];

/** The lazy pages each address opens, a redirect's destination included; first match wins. */
const PAGES_BY_PATH: readonly (readonly [path: string, pages: readonly Page[]])[] = [
  [JOBS_PATHS.overview, [JobsOverviewPage]],
  [JOBS_PATHS.search, [JobsSearchRoute]],
  [JOBS_PATHS.companies, [CompaniesPage]],
  [JOBS_PATHS.followUps, [PipelineLayout, FollowUpsPage]],
  [JOBS_PATHS.inbox, [PipelineLayout, InboxPage]],
  [JOBS_PATHS.interviews, INTERVIEWS],
  [JOBS_PATHS.scheduler, INTERVIEWS],
  ['/jobs/interviews', INTERVIEWS],
  [JOBS_PATHS.network, [PipelineLayout, NetworkCrmPage]],
  [JOBS_PATHS.pipeline, [PipelineLayout, ApplicationsPage]],
  [JOBS_PATHS.workSearch, [PipelineLayout, WorkSearchPage]],
  [JOBS_PATHS.resumes, [ResumesPage]],
  ['/jobs/resume-parser', [ResumesPage]],
  ['/jobs/cover-letters', WRITING_KIT],
  [JOBS_PATHS.applyAI, AI_APPLY],
  [JOBS_PATHS.applyProfile, WRITING_KIT],
  [JOBS_PATHS.applyCoverLetters, WRITING_KIT],
  [JOBS_PATHS.applyTemplates, WRITING_KIT],
  [JOBS_PATHS.applyKits, WRITING_KIT],
  [JOBS_PATHS.apply, AI_APPLY],
  [JOBS_PATHS.market, [MarketLayout, MarketHubPage]],
  [JOBS_PATHS.settings, [JobsSettingsPage]],
  [JOBS_PATHS.privateWorkspace, [PrivateWorkspace]],
  [JOBS_PATHS.getStarted, [GetStartedPage]],
  [JOBS_PATHS.connect, [ConnectAppPage]],
  [JOBS_PATHS.employer, [EmployerRoute]],
];

/**
 * Cold load: start the chunk of the page this address opens, without waiting for
 * the suite around it to render. It is the same request the page itself makes.
 */
export function preloadJobsRoute(pathname: string): Promise<unknown> {
  const path = pathname.replace(/\/+$/, '');
  const pages =
    path === JOBS_PATHS.home
      ? [JobsHome]
      : PAGES_BY_PATH.find(([base]) => path === base || path.startsWith(`${base}/`))?.[1];
  return Promise.all((pages ?? []).map((page) => page.preload()));
}
