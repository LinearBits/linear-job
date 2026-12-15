import type { FeatureFlagKey } from '@/lib/featureFlags';

/**
 * The Jobs module flags. Each switches one part of /jobs off — its pages, its
 * nav entries and its API routes — and leaves the rest running. They all
 * depend on the `jobs` master switch; search, companies and the application
 * tracker answer to that switch alone.
 */
export type JobsModuleFlag = Extract<
  FeatureFlagKey,
  | 'jobs_resumes'
  | 'jobs_ai_apply'
  | 'jobs_inbox'
  | 'jobs_interviews'
  | 'jobs_market'
  | 'jobs_writing_kit'
  | 'jobs_hiring'
  | 'jobs_extension'
  | 'jobs_connectors'
>;

/** What the "switched off" page calls each module. */
export const JOBS_MODULE_NAMES: Readonly<Record<JobsModuleFlag, string>> = {
  jobs_resumes: 'Résumé Studio',
  jobs_ai_apply: 'AI Apply',
  jobs_inbox: 'The apply inbox',
  jobs_interviews: 'Interviews',
  jobs_market: 'Market & salaries',
  jobs_writing_kit: 'The Writing Kit',
  jobs_hiring: 'The Hiring studio',
  jobs_extension: 'The Job Companion',
  jobs_connectors: 'Assistant connections',
};

/** In-module path prefixes (as in `JOBS_PATHS`) and the module that owns each. */
const MODULE_PATHS: ReadonlyArray<readonly [prefix: string, flag: JobsModuleFlag]> = [
  ['/resumes', 'jobs_resumes'],
  ['/apply/ai', 'jobs_ai_apply'],
  ['/pipeline/inbox', 'jobs_inbox'],
  ['/pipeline/interviews', 'jobs_interviews'],
  ['/pipeline/scheduler', 'jobs_interviews'],
  ['/market', 'jobs_market'],
  ['/apply/profile', 'jobs_writing_kit'],
  ['/apply/cover-letters', 'jobs_writing_kit'],
  ['/apply/templates', 'jobs_writing_kit'],
  ['/apply/kits', 'jobs_writing_kit'],
  ['/employer', 'jobs_hiring'],
  ['/connect', 'jobs_connectors'],
];

/**
 * The module owning a Jobs page, from its in-module path (`/market/salaries`)
 * or its address (`/jobs/market/salaries?x=1`); null for pages only the
 * `jobs` master switch governs.
 */
export function jobsModuleForPath(path: string): JobsModuleFlag | null {
  let pathname = path.split(/[?#]/)[0] ?? '';
  if (pathname === '/jobs' || pathname.startsWith('/jobs/')) pathname = pathname.slice(5) || '/';
  for (const [prefix, flag] of MODULE_PATHS) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return flag;
  }
  return null;
}
