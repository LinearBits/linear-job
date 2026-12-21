/**
 * @vitest-environment happy-dom
 */
import { render, screen } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApplyKitLayout, AIApplyPage, WritingKitHubPage } from '@jobs/shell/apply';
import {
  ApplicationsPage,
  FollowUpsPage,
  InboxPage,
  InterviewsHubPage,
  NetworkCrmPage,
  PipelineLayout,
} from '@jobs/shell/pipeline';
import * as pages from './jobsPages';

const loads = vi.hoisted(() => ({ search: 0 }));
vi.mock('@jobs/shell/hub/job-search/JobsSearchRoute', () => {
  loads.search += 1;
  return { JobsSearchRoute: () => <p>Search page</p> };
});

const ALL = {
  ...Object.fromEntries(Object.entries(pages).filter(([name]) => name !== 'preloadJobsRoute')),
  ApplyKitLayout,
  AIApplyPage,
  WritingKitHubPage,
  ApplicationsPage,
  FollowUpsPage,
  InboxPage,
  InterviewsHubPage,
  NetworkCrmPage,
  PipelineLayout,
} as Record<string, { preload: () => Promise<unknown> }>;

function preloadedBy(pathname: string): string[] {
  const started: string[] = [];
  for (const [name, page] of Object.entries(ALL)) {
    vi.spyOn(page, 'preload').mockImplementation(() => {
      started.push(name);
      return Promise.resolve();
    });
  }
  void pages.preloadJobsRoute(pathname);
  return started.sort();
}

afterEach(() => vi.restoreAllMocks());

describe('preloadJobsRoute', () => {
  it.each([
    ['/jobs', ['JobsHome']],
    ['/jobs/', ['JobsHome']],
    ['/jobs/overview', ['JobsOverviewPage']],
    ['/jobs/search', ['JobsSearchRoute']],
    ['/jobs/companies', ['CompaniesPage']],
    ['/jobs/pipeline', ['ApplicationsPage', 'PipelineLayout']],
    ['/jobs/pipeline/follow-ups', ['FollowUpsPage', 'PipelineLayout']],
    ['/jobs/pipeline/inbox', ['InboxPage', 'PipelineLayout']],
    ['/jobs/pipeline/interviews/mock/42', ['InterviewsHubPage', 'PipelineLayout']],
    ['/jobs/pipeline/scheduler', ['InterviewsHubPage', 'PipelineLayout']],
    ['/jobs/pipeline/network', ['NetworkCrmPage', 'PipelineLayout']],
    ['/jobs/work-search', ['PipelineLayout', 'WorkSearchPage']],
    ['/jobs/resumes', ['ResumesPage']],
    ['/jobs/resume-parser/templates', ['ResumesPage']],
    ['/jobs/apply', ['AIApplyPage', 'ApplyKitLayout']],
    ['/jobs/apply/ai', ['AIApplyPage', 'ApplyKitLayout']],
    ['/jobs/apply/kits', ['ApplyKitLayout', 'WritingKitHubPage']],
    ['/jobs/market/salaries', ['MarketHubPage', 'MarketLayout']],
    ['/jobs/settings/notifications', ['JobsSettingsPage']],
    ['/jobs/employer/applicants', ['EmployerRoute']],
    ['/jobs/searching', []],
    ['/learn', []],
  ])('%s starts %j', (pathname, expected) => {
    expect(preloadedBy(pathname)).toEqual(expected);
  });

  it('shares the request the page makes, which then renders without a fallback', async () => {
    await pages.preloadJobsRoute('/jobs/search');
    const Search = pages.JobsSearchRoute;
    render(
      <Suspense fallback={<p>Loading</p>}>
        <Search />
      </Suspense>,
    );
    expect(screen.getByText('Search page')).toBeTruthy();
    expect(screen.queryByText('Loading')).toBeNull();
    expect(loads.search).toBe(1);
  });
});
