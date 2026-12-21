import { describe, expect, it } from 'vitest';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { applicationSources, jobSiteName, matchReason } from './applicationSource';

describe('jobSiteName', () => {
  it.each([
    ['https://uk.indeed.com/viewjob?jk=1', 'Indeed'],
    ['https://www.linkedin.com/jobs/view/1', 'LinkedIn'],
    ['https://acme.wd5.myworkdayjobs.com/en-US/careers/job/1', 'Workday'],
    ['https://careers.acme.com/openings/42', 'careers.acme.com'],
    ['https://notindeed.example.com/1', 'notindeed.example.com'],
    ['javascript:alert(1)', ''],
    [undefined, ''],
  ])('names %s "%s"', (url, name) => {
    expect(jobSiteName(url)).toBe(name);
  });
});

describe('applicationSources', () => {
  it('lists the first website first and each website once', () => {
    const app = {
      sourceUrl: 'https://www.indeed.com/viewjob?jk=1',
      seenOn: [
        { url: 'https://www.linkedin.com/jobs/view/2', site: 'linkedin.com', firstSeenAt: '' },
        {
          url: 'https://www.indeed.com/viewjob?jk=1&from=mail',
          site: 'indeed.com',
          firstSeenAt: '',
        },
        { url: 'javascript:alert(1)', site: 'x', firstSeenAt: '' },
      ],
    } as unknown as Application;
    expect(applicationSources(app)).toEqual([
      { site: 'Indeed', url: 'https://www.indeed.com/viewjob?jk=1' },
      { site: 'LinkedIn', url: 'https://www.linkedin.com/jobs/view/2' },
    ]);
  });

  it('is empty for a job typed in without a link', () => {
    expect(applicationSources({} as Application)).toEqual([]);
  });
});

describe('matchReason', () => {
  const fit = (matchedSkills: string[]) =>
    ({ score: 80, verdict: 'strong', matchedSkills, missingSkills: [] }) as Application['fit'];

  it('names the first shared skills and counts the rest', () => {
    expect(matchReason(fit(['go', 'kubernetes']))).toBe('Go, Kubernetes');
    expect(matchReason(fit(['go', 'kubernetes', 'aws', 'docker', 'python']))).toMatch(
      / and 2 more$/,
    );
  });

  it('says nothing without a match', () => {
    expect(matchReason(fit([]))).toBe('');
    expect(matchReason(undefined)).toBe('');
  });
});
