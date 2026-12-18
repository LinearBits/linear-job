import { describe, expect, it } from 'vitest';
import {
  JOBS_LINK_PATHS,
  jobsAtCompanyLink,
  jobsForSkillLink,
  jobsLink,
} from '@/lib/navigation/jobsRoute';
import { resolveInitialJobsFilter } from '@jobs/shell/hub/job-search/jobSearchRouteState';
import { JOBS_PATHS, jobsHref } from './jobsPaths';

describe('Learn → Jobs links', () => {
  it('matches the Jobs router table for every page Learn links to', () => {
    for (const [page, path] of Object.entries(JOBS_LINK_PATHS)) {
      expect(JOBS_PATHS[page as keyof typeof JOBS_PATHS], page).toBe(jobsHref(path));
      expect(jobsLink(page as keyof typeof JOBS_LINK_PATHS)).toBe(jobsHref(path));
    }
  });

  it('opens the board filtered by company or skill', () => {
    const company = new URL(jobsAtCompanyLink(' Stripe '), 'https://x.test');
    expect(company.pathname).toBe(jobsHref(JOBS_PATHS.search));
    expect(resolveInitialJobsFilter(company.search).company).toBe('Stripe');

    const skill = new URL(jobsForSkillLink('Kubernetes'), 'https://x.test');
    expect(resolveInitialJobsFilter(skill.search).query).toBe('Kubernetes');
  });

  it('drops empty query values', () => {
    expect(jobsLink('pipeline', { q: '' })).toBe(jobsHref(JOBS_PATHS.pipeline));
  });

  it('exposes the dedicated Pipeline follow-ups workspace path', () => {
    expect(JOBS_PATHS.followUps).toBe('/jobs/pipeline/follow-ups');
  });
});
