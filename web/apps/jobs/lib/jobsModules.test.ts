import { describe, expect, it } from 'vitest';
import { FEATURE_FLAG_KEYS, FEATURE_FLAGS } from '@/lib/featureFlags';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { JOBS_MODULE_NAMES, jobsModuleForPath, type JobsModuleFlag } from './jobsModules';

const moduleFlags = Object.keys(JOBS_MODULE_NAMES) as JobsModuleFlag[];

describe('jobs module flags', () => {
  it('names every module flag the registry declares, all on by default under jobs', () => {
    const registered = FEATURE_FLAG_KEYS.filter(
      (key) => FEATURE_FLAGS[key].group === 'jobs' && key !== 'jobs' && key !== 'jobs_customers',
    );
    expect([...registered].sort()).toEqual([...moduleFlags].sort());
    for (const key of moduleFlags) {
      const def = FEATURE_FLAGS[key];
      expect(def.defaultOn, key).toBe(true);
      expect(def.lifecycle, key).toBe('ga');
      expect(def.enforcement, key).toBe('client_server');
    }
    // Jobs is open to everyone unless an operator turns the preview back on.
    expect(FEATURE_FLAGS.jobs_customers.defaultOn).toBe(true);
  });

  it('maps each module page to its flag and leaves the core pages to the master switch', () => {
    expect(jobsModuleForPath(JOBS_PATHS.resumes)).toBe('jobs_resumes');
    expect(jobsModuleForPath(JOBS_PATHS.applyAI)).toBe('jobs_ai_apply');
    expect(jobsModuleForPath(`${JOBS_PATHS.applyAI}?view=setup#extension`)).toBe('jobs_ai_apply');
    expect(jobsModuleForPath(JOBS_PATHS.inbox)).toBe('jobs_inbox');
    expect(jobsModuleForPath(JOBS_PATHS.interviews)).toBe('jobs_interviews');
    expect(jobsModuleForPath(JOBS_PATHS.mockInterviews)).toBe('jobs_interviews');
    expect(jobsModuleForPath(JOBS_PATHS.scheduler)).toBe('jobs_interviews');
    expect(jobsModuleForPath(JOBS_PATHS.salaries)).toBe('jobs_market');
    expect(jobsModuleForPath(JOBS_PATHS.applyTemplates)).toBe('jobs_writing_kit');
    expect(jobsModuleForPath(JOBS_PATHS.employer)).toBe('jobs_hiring');
    expect(jobsModuleForPath(JOBS_PATHS.connect)).toBe('jobs_connectors');
    // The palette's hints carry the /jobs basename.
    expect(jobsModuleForPath('/jobs/market/salaries')).toBe('jobs_market');
    for (const core of [
      JOBS_PATHS.home,
      JOBS_PATHS.search,
      JOBS_PATHS.companies,
      JOBS_PATHS.pipeline,
      JOBS_PATHS.workSearch,
      JOBS_PATHS.settings,
      JOBS_PATHS.extensionPrivacy,
      '/jobs',
      '/resumes-archive',
    ]) {
      expect(jobsModuleForPath(core), core).toBeNull();
    }
  });
});
